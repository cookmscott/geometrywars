// Scene renderer: ink composite, flow motes, glowing line geometry, bloom, final grade.
import { ARENA_W, ARENA_H } from './config.js';
import { compile, createTarget, disposeTarget, bindTex, FS_VS, HDR } from './gl.js';

// Every piece of geometry in the game is a glowing capsule: a line segment with
// a hot core and a soft halo. A zero-length segment with negative width is a
// pure soft glow disc.
export class LineBatch {
  constructor(max = 40000) {
    this.max = max;
    this.data = new Float32Array(max * 8);
    this.n = 0;
  }

  clear() { this.n = 0; }

  seg(ax, ay, bx, by, w, r, g, b) {
    if (this.n >= this.max) return;
    const d = this.data, i = this.n++ * 8;
    d[i] = ax; d[i + 1] = ay; d[i + 2] = bx; d[i + 3] = by;
    d[i + 4] = w; d[i + 5] = r; d[i + 6] = g; d[i + 7] = b;
  }

  glow(x, y, rad, r, g, b) { this.seg(x, y, x, y, -rad, r, g, b); }

  ring(x, y, rad, n, w, r, g, b, rot = 0) {
    const step = Math.PI * 2 / n;
    let px = x + Math.cos(rot) * rad, py = y + Math.sin(rot) * rad;
    for (let i = 1; i <= n; i++) {
      const a = rot + i * step;
      const qx = x + Math.cos(a) * rad, qy = y + Math.sin(a) * rad;
      this.seg(px, py, qx, qy, w, r, g, b);
      px = qx; py = qy;
    }
  }
}

const LINE_VS = `#version 300 es
layout(location=0) in vec4 iAB;
layout(location=1) in vec4 iWC;
uniform vec2 uCamPos; uniform vec2 uCamScale;
out vec2 vP; flat out float vLen; flat out float vW; flat out float vSoft; flat out vec3 vCol;
void main(){
  vec2 a = iAB.xy, b = iAB.zw;
  float w = abs(iWC.x);
  vec2 d = b - a;
  float len = length(d);
  vec2 t = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-t.y, t.x);
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  float x = mix(-w, len + w, c.x), y = mix(-w, w, c.y);
  vP = vec2(x, y); vLen = len; vW = w; vSoft = iWC.x < 0.0 ? 1.0 : 0.0; vCol = iWC.yzw;
  gl_Position = vec4((a + t * x + n * y - uCamPos) * uCamScale, 0.0, 1.0);
}`;

const LINE_FS = HDR + `
in vec2 vP; flat in float vLen; flat in float vW; flat in float vSoft; flat in vec3 vCol;
uniform float uShade;
out vec4 o;
void main(){
  float dx = max(max(-vP.x, vP.x - vLen), 0.0);
  float d = length(vec2(dx, vP.y)) / vW;
  if (uShade > 0.5) {
    // shade pass: how much of what is underneath to remove
    o = vec4(vCol * (1.0 - smoothstep(0.0, 1.0, d)), 1.0);
    return;
  }
  float halo = max(1.0 - d, 0.0);
  halo = halo * halo * halo;
  float core = (1.0 - smoothstep(0.1, 0.26, d)) * (1.0 - vSoft);
  float peak = max(vCol.r, max(vCol.g, vCol.b));
  // the core is lifted part of the way to white so deep blue or red still
  // reads as a bright line, but stays under the point where the tonemapper
  // would bleach it: the hue has to survive in the line itself
  vec3 hot = mix(vCol, vec3(peak), 0.24);
  o = vec4(vCol * halo * mix(0.55, 0.55, vSoft) + hot * core * 0.92, 1.0);
}`;

const INK_FS = HDR + `
in vec2 vUv; out vec4 o;
uniform sampler2D uDye; uniform sampler2D uVel;
uniform vec2 uCamPos; uniform vec2 uView; uniform vec2 uArena; uniform vec2 uDyeTexel;
uniform vec3 uWallCol;
float lum(vec3 c){ return dot(c, vec3(0.3, 0.5, 0.2)); }
void main(){
  vec2 world = uCamPos + (vUv - 0.5) * uView;
  vec2 fuv = world / uArena;
  vec2 e = min(fuv, 1.0 - fuv) * uArena;
  float edge = min(e.x, e.y);
  vec3 col;
  if (edge < 0.0) {
    float h = smoothstep(0.9, 1.0, abs(fract((world.x + world.y) / 30.0) * 2.0 - 1.0));
    col = uWallCol * (0.03 + h * 0.09) * exp(edge / 110.0);
  } else {
    vec3 d = texture(uDye, fuv).rgb;
    vec2 t = uDyeTexel * 1.3;
    float lx = lum(texture(uDye, fuv + vec2(t.x, 0.0)).rgb) - lum(texture(uDye, fuv - vec2(t.x, 0.0)).rgb);
    float ly = lum(texture(uDye, fuv + vec2(0.0, t.y)).rgb) - lum(texture(uDye, fuv - vec2(0.0, t.y)).rgb);
    vec3 n = normalize(vec3(-lx, -ly, 0.16));
    vec3 L = normalize(vec3(-0.45, 0.6, 0.66));
    float diff = max(dot(n, L), 0.0);
    float spec = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 36.0);
    float l0 = lum(d);
    float m = max(d.r, max(d.g, d.b));
    vec3 hue = pow(d / max(m, 1e-4), vec3(1.7));               // drop the weaker channels: a purer hue
    float y = dot(hue, vec3(0.2126, 0.7152, 0.0722));
    hue *= min(mix(1.0, 0.4 / max(y, 0.08), 0.55), 1.7);       // yellow and green down, blue and red up
    vec3 body = hue * (1.0 - exp(-m * 2.3)) * 0.44;             // ink owns the mid-values, geometry the highlights
    vec3 ink = body * (0.5 + 0.75 * diff) + vec3(0.85, 0.93, 1.0) * spec * smoothstep(0.03, 0.6, l0) * 0.2;
    float sp = length(texture(uVel, fuv).xy);
    vec3 base = vec3(0.004, 0.006, 0.013) + vec3(0.01, 0.028, 0.07) * smoothstep(30.0, 650.0, sp);
    col = base + ink + uWallCol * exp(-edge / 16.0) * 0.12;
  }
  o = vec4(col, 1.0);
}`;

// Motes: each is a short streak from its position back along the flow.
const MOTE_VS = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uState; uniform sampler2D uVel; uniform sampler2D uDye;
uniform int uW; uniform vec2 uArena; uniform vec2 uCamPos; uniform vec2 uCamScale;
out vec3 vCol;
void main(){
  int id = gl_VertexID >> 1;
  float tail = float(gl_VertexID & 1);
  vec4 s = texelFetch(uState, ivec2(id % uW, id / uW), 0);
  vec2 uv = s.xy / uArena;
  vec2 v = textureLod(uVel, uv, 0.0).xy;
  vec3 dye = textureLod(uDye, uv, 0.0).rgb;
  float sp = length(v);
  vec2 dir = sp > 1e-3 ? v / sp : vec2(1.0, 0.0);
  float len = clamp(sp * 0.04, 1.6, 30.0);
  vec2 p = s.xy - dir * len * tail;
  float fade = smoothstep(0.0, 0.7, s.z) * smoothstep(0.0, 0.7, s.w - s.z);
  float m = max(dye.r, max(dye.g, dye.b));
  vec3 tint = mix(vec3(0.4, 0.58, 1.0), dye / (m + 1e-3), clamp(m * 2.5, 0.0, 0.8));
  float b = (0.07 + 0.75 * smoothstep(12.0, 420.0, sp)) * fade;
  vCol = tint * b * (1.0 - tail);
  gl_Position = vec4((p - uCamPos) * uCamScale, 0.0, 1.0);
}`;

const MOTE_FS = HDR + `
in vec3 vCol; out vec4 o;
void main(){ o = vec4(vCol, 1.0); }`;

const DOWN_FS = HDR + `
in vec2 vUv; out vec4 o;
uniform sampler2D uTex; uniform vec2 uTexel; uniform vec2 uKnee;
vec3 tap(vec2 uv){
  vec3 c = texture(uTex, uv).rgb;
  if (uKnee.y > 0.0) c *= smoothstep(uKnee.x, uKnee.y, max(c.r, max(c.g, c.b)));
  return c;
}
void main(){
  vec3 c = tap(vUv) * 4.0;
  c += tap(vUv + uTexel);
  c += tap(vUv - uTexel);
  c += tap(vUv + vec2(uTexel.x, -uTexel.y));
  c += tap(vUv - vec2(uTexel.x, -uTexel.y));
  o = vec4(c / 8.0, 1.0);
}`;

const UP_FS = HDR + `
in vec2 vUv; out vec4 o;
uniform sampler2D uTex; uniform vec2 uTexel; uniform float uGain;
void main(){
  vec2 h = uTexel * 0.5;
  vec3 c = texture(uTex, vUv + vec2(-h.x * 2.0, 0.0)).rgb;
  c += texture(uTex, vUv + vec2(h.x * 2.0, 0.0)).rgb;
  c += texture(uTex, vUv + vec2(0.0, h.y * 2.0)).rgb;
  c += texture(uTex, vUv + vec2(0.0, -h.y * 2.0)).rgb;
  c += texture(uTex, vUv + vec2(-h.x, h.y)).rgb * 2.0;
  c += texture(uTex, vUv + vec2(h.x, h.y)).rgb * 2.0;
  c += texture(uTex, vUv + vec2(h.x, -h.y)).rgb * 2.0;
  c += texture(uTex, vUv + vec2(-h.x, -h.y)).rgb * 2.0;
  o = vec4(c / 12.0 * uGain, 1.0);
}`;

const FINAL_FS = HDR + `
in vec2 vUv; out vec4 o;
uniform sampler2D uScene; uniform sampler2D uBloom;
uniform float uTime; uniform float uBloom_k; uniform float uAberration; uniform float uFlash;
vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main(){
  vec2 c = vUv - 0.5;
  float r2 = dot(c, c);
  vec2 off = c * r2 * uAberration;
  vec3 col = vec3(texture(uScene, vUv + off).r, texture(uScene, vUv).g, texture(uScene, vUv - off).b);
  col += texture(uBloom, vUv).rgb * uBloom_k;
  col += vec3(0.75, 0.9, 1.0) * uFlash;
  col *= 1.0 - r2 * 0.85;
  col = aces(col * 1.05);
  col = pow(col, vec3(1.0 / 2.2));
  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * 0.014;
  o = vec4(col, 1.0);
}`;

export class Renderer {
  constructor(gl, fluid, q) {
    this.gl = gl;
    this.fluid = fluid;
    this.q = q;
    this.lines = new LineBatch();
    this.shades = new LineBatch(4096);    // soft dark pools under things that must read
    this.top = { lines: new LineBatch(2048), shades: new LineBatch(64) };
    this.prog = {
      line: compile(gl, LINE_VS, LINE_FS),
      ink: compile(gl, FS_VS, INK_FS),
      mote: compile(gl, MOTE_VS, MOTE_FS),
      down: compile(gl, FS_VS, DOWN_FS),
      up: compile(gl, FS_VS, UP_FS),
      final: compile(gl, FS_VS, FINAL_FS),
    };
    this.vao = gl.createVertexArray();
    this.lineVao = gl.createVertexArray();
    this.lineBuf = gl.createBuffer();
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.lines.data.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);

    this.scene = null;
    this.bloom = [];
    this.w = 0; this.h = 0;
    this.flash = 0;
    this.wallCol = [0.1, 0.85, 1.0];
  }

  setQuality(q) {
    this.q = q;
    const w = this.w, h = this.h;
    this.w = 0;
    if (w) this.resize(w, h);
  }

  resize(w, h) {
    if (w === this.w && h === this.h) return;
    const gl = this.gl;
    this.w = w; this.h = h;
    disposeTarget(gl, this.scene);
    for (const b of this.bloom) disposeTarget(gl, b);
    this.scene = createTarget(gl, w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
    this.bloom = [];
    for (let i = 0; i < this.q.bloom; i++) {
      const bw = Math.max(2, w >> (i + 1)), bh = Math.max(2, h >> (i + 1));
      this.bloom.push(createTarget(gl, bw, bh, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR));
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // cam: world centre of the view; view: world size of the view.
  render(cam, view, time) {
    const gl = this.gl, P = this.prog, fluid = this.fluid;
    if (!this.scene) return;
    const sx = 2 / view.w, sy = 2 / view.h;
    const tri = () => gl.drawArrays(gl.TRIANGLES, 0, 3);

    // --- scene ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fbo);
    gl.viewport(0, 0, this.w, this.h);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);

    let p = P.ink;
    gl.useProgram(p.p);
    bindTex(gl, 0, fluid.dye.read.tex, p.u.uDye);
    bindTex(gl, 1, fluid.vel.read.tex, p.u.uVel);
    gl.uniform2f(p.u.uCamPos, cam.x, cam.y);
    gl.uniform2f(p.u.uView, view.w, view.h);
    gl.uniform2f(p.u.uArena, ARENA_W, ARENA_H);
    gl.uniform2f(p.u.uDyeTexel, 1 / fluid.dye.w, 1 / fluid.dye.h);
    gl.uniform3f(p.u.uWallCol, this.wallCol[0], this.wallCol[1], this.wallCol[2]);
    tri();

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);

    p = P.mote;
    gl.useProgram(p.p);
    bindTex(gl, 0, fluid.motes.read.tex, p.u.uState);
    bindTex(gl, 1, fluid.vel.read.tex, p.u.uVel);
    bindTex(gl, 2, fluid.dye.read.tex, p.u.uDye);
    gl.uniform1i(p.u.uW, fluid.moteW);
    gl.uniform2f(p.u.uArena, ARENA_W, ARENA_H);
    gl.uniform2f(p.u.uCamPos, cam.x, cam.y);
    gl.uniform2f(p.u.uCamScale, sx, sy);
    gl.drawArrays(gl.LINES, 0, fluid.moteCount * 2);

    const L = this.lines, S = this.shades;
    p = P.line;
    gl.useProgram(p.p);
    gl.uniform2f(p.u.uCamPos, cam.x, cam.y);
    gl.uniform2f(p.u.uCamScale, sx, sy);
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    const pass = (S, L) => {
      if (S.n) {
        gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_COLOR);
        gl.uniform1f(p.u.uShade, 1);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, S.data, 0, S.n * 8);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, S.n);
        gl.blendFunc(gl.ONE, gl.ONE);
      }
      if (L.n) {
        gl.uniform1f(p.u.uShade, 0);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, L.data, 0, L.n * 8);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, L.n);
      }
    };
    pass(S, L);
    // the top layer (the player's ship) clears its own dark margin through
    // everything drawn before it: sparks, enemy halos, rings
    pass(this.top.shades, this.top.lines);
    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);

    // --- bloom: blur down the chain, then add each level back up ---
    p = P.down;
    gl.useProgram(p.p);
    let src = this.scene;
    gl.uniform2f(p.u.uKnee, 0.55, 1.25);
    for (const dst of this.bloom) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
      gl.viewport(0, 0, dst.w, dst.h);
      bindTex(gl, 0, src.tex, p.u.uTex);
      gl.uniform2f(p.u.uTexel, 1 / src.w, 1 / src.h);
      tri();
      gl.uniform2f(p.u.uKnee, -1, -1);
      src = dst;
    }
    p = P.up;
    gl.useProgram(p.p);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = this.bloom.length - 1; i > 0; i--) {
      const from = this.bloom[i], to = this.bloom[i - 1];
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
      gl.viewport(0, 0, to.w, to.h);
      bindTex(gl, 0, from.tex, p.u.uTex);
      gl.uniform2f(p.u.uTexel, 1 / from.w, 1 / from.h);
      gl.uniform1f(p.u.uGain, 1.0);
      tri();
    }
    gl.disable(gl.BLEND);

    // --- final grade ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.w, this.h);
    p = P.final;
    gl.useProgram(p.p);
    bindTex(gl, 0, this.scene.tex, p.u.uScene);
    bindTex(gl, 1, this.bloom[0].tex, p.u.uBloom);
    gl.uniform1f(p.u.uTime, time);
    gl.uniform1f(p.u.uBloom_k, 0.3);
    gl.uniform1f(p.u.uAberration, 0.035);
    gl.uniform1f(p.u.uFlash, this.flash);
    tri();
  }
}
