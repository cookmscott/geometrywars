// GPU fluid: a stable-fluids solver on the arena, with extras the game needs.
//  - velocity is stored in world units per second, on a grid of square cells
//  - "sources" add divergence, so blasts push outward and sinks pull inward
//    while staying an incompressible solve everywhere else
//  - a low-res copy of the velocity field is read back asynchronously so
//    gameplay objects can ride the currents
//  - a field of motes is advected on the GPU to show the flow where no ink is
import { ARENA_W, ARENA_H } from './config.js';
import { compile, createTarget, createDouble, disposeTarget, bindTex, FS_VS, HDR } from './gl.js';

export const VMAX = 1600;
const RB_W = 128, RB_H = 80;
const VEL_DAMP = 0.55;     // per second
const DYE_DAMP = 0.36;     // per second, for the thinnest ink
const DYE_DENSE = 0.9;     // extra fade per second per unit of ink
const VORTICITY = 16;
const DYE_THIN = 0.55;     // how strongly ink thins inside a blast
const MAX_VEL = 4096, MAX_DYE = 4096, MAX_SRC = 1024;

const ADVECT_FS = HDR + `
in vec2 vUv; out vec4 o;
uniform sampler2D uVel; uniform sampler2D uSrc; uniform sampler2D uSource;
uniform vec2 uInvArena; uniform vec2 uTexel;
uniform float uDt; uniform float uDecay; uniform float uWall; uniform float uMax; uniform float uThin; uniform float uDense;
void main(){
  vec2 v = texture(uVel, vUv).xy;
  vec4 r = texture(uSrc, vUv - uDt * v * uInvArena) * uDecay;
  if (uWall > 0.5) {
    vec2 e = min(vUv, 1.0 - vUv) / uTexel;
    float m = clamp(min(e.x, e.y) - 0.5, 0.0, 1.0);
    r.xy = clamp(r.xy, -uMax, uMax) * m;
  } else {
    // ink thins where the fluid expands, and thick ink fades faster than
    // thin wisps, so it can never pile up and wash the arena out
    r.rgb *= clamp(exp(-uThin * texture(uSource, vUv).x), 0.0, 1.0);
    r.rgb *= exp(-uDense * max(r.r, max(r.g, r.b)));
    r.rgb = min(r.rgb, vec3(uMax));
  }
  o = r;
}`;

const CURL_FS = HDR + `
in vec2 vUv; out vec4 o;
uniform sampler2D uVel; uniform vec2 uTexel;
void main(){
  float L = texture(uVel, vUv - vec2(uTexel.x, 0.0)).y;
  float R = texture(uVel, vUv + vec2(uTexel.x, 0.0)).y;
  float B = texture(uVel, vUv - vec2(0.0, uTexel.y)).x;
  float T = texture(uVel, vUv + vec2(0.0, uTexel.y)).x;
  o = vec4(0.5 * ((R - L) - (T - B)), 0.0, 0.0, 1.0);
}`;

// Vorticity confinement: push along N x w, where N points up the gradient of |w|.
const VORT_FS = HDR + `
in vec2 vUv; out vec4 o;
uniform sampler2D uVel; uniform sampler2D uCurl; uniform vec2 uTexel;
uniform float uDt; uniform float uStrength;
void main(){
  float L = abs(texture(uCurl, vUv - vec2(uTexel.x, 0.0)).x);
  float R = abs(texture(uCurl, vUv + vec2(uTexel.x, 0.0)).x);
  float B = abs(texture(uCurl, vUv - vec2(0.0, uTexel.y)).x);
  float T = abs(texture(uCurl, vUv + vec2(0.0, uTexel.y)).x);
  float C = texture(uCurl, vUv).x;
  vec2 g = 0.5 * vec2(R - L, T - B);
  g /= length(g) + 1e-4;
  vec2 f = vec2(g.y, -g.x) * C * uStrength;
  o = vec4(texture(uVel, vUv).xy + f * uDt, 0.0, 1.0);
}`;

const DIV_FS = HDR + `
in vec2 vUv; out vec4 o;
uniform sampler2D uVel; uniform sampler2D uSource; uniform vec2 uTexel;
void main(){
  float L = texture(uVel, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture(uVel, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uVel, vUv - vec2(0.0, uTexel.y)).y;
  float T = texture(uVel, vUv + vec2(0.0, uTexel.y)).y;
  o = vec4(0.5 * (R - L + T - B) - texture(uSource, vUv).x, 0.0, 0.0, 1.0);
}`;

const JACOBI_FS = HDR + `
in vec2 vUv; out vec4 o;
uniform sampler2D uP; uniform sampler2D uDiv; uniform vec2 uTexel; uniform float uScale;
void main(){
  float L = texture(uP, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture(uP, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uP, vUv - vec2(0.0, uTexel.y)).x;
  float T = texture(uP, vUv + vec2(0.0, uTexel.y)).x;
  o = vec4(((L + R + B + T) * uScale - texture(uDiv, vUv).x) * 0.25, 0.0, 0.0, 1.0);
}`;

const GRAD_FS = HDR + `
in vec2 vUv; out vec4 o;
uniform sampler2D uP; uniform sampler2D uVel; uniform vec2 uTexel;
void main(){
  float L = texture(uP, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture(uP, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uP, vUv - vec2(0.0, uTexel.y)).x;
  float T = texture(uP, vUv + vec2(0.0, uTexel.y)).x;
  o = vec4(texture(uVel, vUv).xy - 0.5 * vec2(R - L, T - B), 0.0, 1.0);
}`;

// Instanced gaussian splats drawn straight into a field with additive blending.
const SPLAT_VS = `#version 300 es
layout(location=0) in vec3 iPR;
layout(location=1) in vec4 iA;
uniform vec2 uInvArena;
out vec2 vL; flat out vec4 vA;
void main(){
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vL = c * 2.6;
  vec2 w = iPR.xy + c * iPR.z * 2.6;
  gl_Position = vec4(w * uInvArena * 2.0 - 1.0, 0.0, 1.0);
  vA = iA;
}`;

const SPLAT_FS = HDR + `
in vec2 vL; flat in vec4 vA; out vec4 o;
uniform int uMode;
void main(){
  float d2 = dot(vL, vL);
  float g = exp(-d2);
  if (uMode == 0) {
    float d = sqrt(d2);
    vec2 dir = vL / (d + 1e-4);
    float ring = g * d * 2.33;
    o = vec4(vA.xy * g + vec2(-dir.y, dir.x) * vA.z * ring, 0.0, 0.0);
  } else if (uMode == 1) {
    // alpha is how much of the ink already there gets covered
    o = vec4(vA.rgb * g, min(1.0, max(vA.r, max(vA.g, vA.b)) * g));
  } else {
    o = vec4(vA.x * g, 0.0, 0.0, 0.0);
  }
}`;

const MOTE_FS = HDR + `
in vec2 vUv; out vec4 o;
uniform sampler2D uState; uniform sampler2D uVel; uniform vec2 uArena;
uniform float uDt; uniform float uTime;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main(){
  vec4 s = texelFetch(uState, ivec2(gl_FragCoord.xy), 0);
  vec2 pos = s.xy;
  float life = s.z - uDt;
  pos += texture(uVel, pos / uArena).xy * uDt;
  float maxLife = s.w;
  if (life <= 0.0 || pos.x < 0.0 || pos.y < 0.0 || pos.x > uArena.x || pos.y > uArena.y) {
    pos = vec2(hash(vUv + uTime), hash(vUv.yx * 1.7 + uTime * 1.37 + 3.1)) * uArena;
    maxLife = 4.0 + 7.0 * hash(vUv * 7.3 + uTime * 0.71);
    life = maxLife;
  }
  o = vec4(pos, life, maxLife);
}`;

// Packs velocity into 16 bits per axis so it can be read back as plain RGBA8.
const PACK_FS = HDR + `
in vec2 vUv; out vec4 o;
uniform sampler2D uVel; uniform float uMax;
void main(){
  vec2 v = floor(clamp(texture(uVel, vUv).xy / uMax * 0.5 + 0.5, 0.0, 1.0) * 65535.0 + 0.5);
  vec2 hi = floor(v / 256.0);
  vec2 lo = v - hi * 256.0;
  o = vec4(hi.x, lo.x, hi.y, lo.y) / 255.0;
}`;

export class Fluid {
  constructor(gl, q) {
    this.gl = gl;
    this.time = 0;
    this.prog = {
      advect: compile(gl, FS_VS, ADVECT_FS),
      curl: compile(gl, FS_VS, CURL_FS),
      vort: compile(gl, FS_VS, VORT_FS),
      div: compile(gl, FS_VS, DIV_FS),
      jacobi: compile(gl, FS_VS, JACOBI_FS),
      grad: compile(gl, FS_VS, GRAD_FS),
      splat: compile(gl, SPLAT_VS, SPLAT_FS),
      mote: compile(gl, FS_VS, MOTE_FS),
      pack: compile(gl, FS_VS, PACK_FS),
    };
    this.vao = gl.createVertexArray();

    this.velQ = new Float32Array(MAX_VEL * 7); this.nVel = 0;
    this.dyeQ = new Float32Array(MAX_DYE * 7); this.nDye = 0;
    this.srcQ = new Float32Array(MAX_SRC * 7); this.nSrc = 0;
    this.bursts = [];

    this.splatVao = gl.createVertexArray();
    this.splatBuf = gl.createBuffer();
    gl.bindVertexArray(this.splatVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.splatBuf);
    gl.bufferData(gl.ARRAY_BUFFER, MAX_VEL * 7 * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);

    // Velocity readback: tiny RGBA8 target -> pixel buffer -> CPU, a frame or two late.
    this.rb = createTarget(gl, RB_W, RB_H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    this.rbBytes = new Uint8Array(RB_W * RB_H * 4);
    this.field = new Float32Array(RB_W * RB_H * 2);
    // Two pixel buffers take turns. Each is read only once its fence has
    // passed, at the start of a step, so the read never waits on the GPU.
    this.pbos = [0, 1].map(() => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, this.rbBytes.byteLength, gl.DYNAMIC_COPY);
      return { buf, sync: null };
    });
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.rbTurn = 0;

    this.setQuality(q);
  }

  setQuality(q) {
    const gl = this.gl;
    if (this.vel) {
      this.vel.dispose(); this.dye.dispose(); this.pressure.dispose(); this.motes.dispose();
      disposeTarget(gl, this.divergence); disposeTarget(gl, this.curl); disposeTarget(gl, this.source);
    }
    this.q = q;
    this.simW = q.simW; this.simH = q.simH;
    this.cell = ARENA_W / q.simW;
    const HF = gl.HALF_FLOAT;
    this.vel = createDouble(gl, q.simW, q.simH, gl.RG16F, gl.RG, HF, gl.LINEAR);
    this.pressure = createDouble(gl, q.simW, q.simH, gl.R32F, gl.RED, gl.FLOAT, gl.NEAREST);
    this.divergence = createTarget(gl, q.simW, q.simH, gl.R16F, gl.RED, HF, gl.NEAREST);
    this.curl = createTarget(gl, q.simW, q.simH, gl.R16F, gl.RED, HF, gl.NEAREST);
    this.source = createTarget(gl, q.simW, q.simH, gl.R16F, gl.RED, HF, gl.LINEAR);
    this.dye = createDouble(gl, q.dyeW, q.dyeH, gl.RGBA16F, gl.RGBA, HF, gl.LINEAR);

    const n = q.motes;
    this.moteW = n;
    this.moteCount = n * n;
    const init = new Float32Array(n * n * 4);
    for (let i = 0; i < n * n; i++) {
      const life = 1 + Math.random() * 9;
      init[i * 4] = Math.random() * ARENA_W;
      init[i * 4 + 1] = Math.random() * ARENA_H;
      init[i * 4 + 2] = life;
      init[i * 4 + 3] = life + 1;
    }
    this.motes = createDouble(gl, n, n, gl.RGBA32F, gl.RGBA, gl.FLOAT, gl.NEAREST, init);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // ---- queues -----------------------------------------------------------
  // Adds velocity (vx, vy) at the centre, plus a tangential swirl peaking at 0.7 r.
  addVel(x, y, r, vx, vy, swirl = 0) {
    if (this.nVel >= MAX_VEL) return;
    const q = this.velQ, i = this.nVel++ * 7;
    q[i] = x; q[i + 1] = y; q[i + 2] = r; q[i + 3] = vx; q[i + 4] = vy; q[i + 5] = swirl; q[i + 6] = 0;
  }

  addDye(x, y, r, cr, cg, cb) {
    if (this.nDye >= MAX_DYE) return;
    const q = this.dyeQ, i = this.nDye++ * 7;
    q[i] = x; q[i + 1] = y; q[i + 2] = r; q[i + 3] = cr; q[i + 4] = cg; q[i + 5] = cb; q[i + 6] = 0;
  }

  // Source strength that gives roughly `edgeSpeed` of outflow at distance `r`.
  srcStrength(r, edgeSpeed) {
    return edgeSpeed / (0.316 * (r / this.cell));
  }

  // One frame of source (positive pushes out, negative pulls in).
  addSource(x, y, r, s) {
    if (this.nSrc >= MAX_SRC) return;
    const q = this.srcQ, i = this.nSrc++ * 7;
    q[i] = x; q[i + 1] = y; q[i + 2] = r; q[i + 3] = s; q[i + 4] = 0; q[i + 5] = 0; q[i + 6] = 0;
  }

  // A blast: outflow that fades over `dur` seconds.
  burst(x, y, r, edgeSpeed, dur) {
    if (this.bursts.length > 400) return;
    this.bursts.push({ x, y, r, s: this.srcStrength(r, edgeSpeed), t: 0, dur });
  }

  // ---- CPU sampling -----------------------------------------------------
  sample(x, y, out) {
    let fx = x / ARENA_W * RB_W - 0.5, fy = y / ARENA_H * RB_H - 0.5;
    if (fx < 0) fx = 0; else if (fx > RB_W - 1.001) fx = RB_W - 1.001;
    if (fy < 0) fy = 0; else if (fy > RB_H - 1.001) fy = RB_H - 1.001;
    const x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0;
    const f = this.field;
    const i00 = (y0 * RB_W + x0) * 2, i10 = i00 + 2, i01 = i00 + RB_W * 2, i11 = i01 + 2;
    const ax = f[i00] + (f[i10] - f[i00]) * tx, bx = f[i01] + (f[i11] - f[i01]) * tx;
    const ay = f[i00 + 1] + (f[i10 + 1] - f[i00 + 1]) * tx, by = f[i01 + 1] + (f[i11 + 1] - f[i01 + 1]) * tx;
    out.x = ax + (bx - ax) * ty;
    out.y = ay + (by - ay) * ty;
    return out;
  }

  // ---- simulation -------------------------------------------------------
  _pass(prog, target) {
    const gl = this.gl;
    gl.useProgram(prog.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.w, target.h);
  }

  _splats(queue, n, mode, target) {
    if (!n) return;
    const gl = this.gl, P = this.prog.splat;
    this._pass(P, target);
    gl.uniform2f(P.u.uInvArena, 1 / ARENA_W, 1 / ARENA_H);
    gl.uniform1i(P.u.uMode, mode);
    gl.bindVertexArray(this.splatVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.splatBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, queue, 0, n * 7);
    gl.enable(gl.BLEND);
    // forces add up; ink layers, so two colours never sum towards white
    if (mode === 1) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); else gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
  }

  step(dt) {
    const gl = this.gl, P = this.prog;
    if (dt <= 0) { this.nVel = this.nDye = this.nSrc = 0; return; }
    this.time += dt;
    const free = this._collect();
    const tx = 1 / this.simW, ty = 1 / this.simH;
    const tri = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);

    // 1. carry velocity along itself
    let p = P.advect;
    this._pass(p, this.vel.write);
    bindTex(gl, 0, this.vel.read.tex, p.u.uVel);
    bindTex(gl, 1, this.vel.read.tex, p.u.uSrc);
    bindTex(gl, 2, this.source.tex, p.u.uSource);
    gl.uniform1f(p.u.uThin, 0);
    gl.uniform2f(p.u.uInvArena, 1 / ARENA_W, 1 / ARENA_H);
    gl.uniform2f(p.u.uTexel, tx, ty);
    gl.uniform1f(p.u.uDt, dt);
    gl.uniform1f(p.u.uDecay, Math.exp(-VEL_DAMP * dt));
    gl.uniform1f(p.u.uWall, 1);
    gl.uniform1f(p.u.uMax, VMAX);
    tri();
    this.vel.swap();

    // 2. forces from the game
    this._splats(this.velQ, this.nVel, 0, this.vel.read);

    // 3. vorticity confinement keeps the swirls alive
    p = P.curl;
    this._pass(p, this.curl);
    bindTex(gl, 0, this.vel.read.tex, p.u.uVel);
    gl.uniform2f(p.u.uTexel, tx, ty);
    tri();
    p = P.vort;
    this._pass(p, this.vel.write);
    bindTex(gl, 0, this.vel.read.tex, p.u.uVel);
    bindTex(gl, 1, this.curl.tex, p.u.uCurl);
    gl.uniform2f(p.u.uTexel, tx, ty);
    gl.uniform1f(p.u.uDt, dt);
    gl.uniform1f(p.u.uStrength, VORTICITY);
    tri();
    this.vel.swap();

    // 4. sources: fading blasts plus whatever the game queued this frame
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      const k = 1 - b.t / b.dur;
      this.addSource(b.x, b.y, b.r, b.s * k * k);
      b.t += dt;
      if (b.t >= b.dur) { this.bursts[i] = this.bursts[this.bursts.length - 1]; this.bursts.pop(); }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.source.fbo);
    gl.viewport(0, 0, this.source.w, this.source.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this._splats(this.srcQ, this.nSrc, 2, this.source);

    // 5. projection: make the field divergence-free, except at sources
    p = P.div;
    this._pass(p, this.divergence);
    bindTex(gl, 0, this.vel.read.tex, p.u.uVel);
    bindTex(gl, 1, this.source.tex, p.u.uSource);
    gl.uniform2f(p.u.uTexel, tx, ty);
    tri();

    p = P.jacobi;
    gl.useProgram(p.p);
    gl.uniform2f(p.u.uTexel, tx, ty);
    bindTex(gl, 1, this.divergence.tex, p.u.uDiv);
    for (let i = 0; i < this.q.iters; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.pressure.write.fbo);
      gl.viewport(0, 0, this.simW, this.simH);
      bindTex(gl, 0, this.pressure.read.tex, p.u.uP);
      gl.uniform1f(p.u.uScale, i === 0 ? 0.9 : 1);
      tri();
      this.pressure.swap();
    }

    p = P.grad;
    this._pass(p, this.vel.write);
    bindTex(gl, 0, this.pressure.read.tex, p.u.uP);
    bindTex(gl, 1, this.vel.read.tex, p.u.uVel);
    gl.uniform2f(p.u.uTexel, tx, ty);
    tri();
    this.vel.swap();

    // 6. ink
    this._splats(this.dyeQ, this.nDye, 1, this.dye.read);
    p = P.advect;
    this._pass(p, this.dye.write);
    bindTex(gl, 0, this.vel.read.tex, p.u.uVel);
    bindTex(gl, 1, this.dye.read.tex, p.u.uSrc);
    bindTex(gl, 2, this.source.tex, p.u.uSource);
    gl.uniform1f(p.u.uThin, DYE_THIN * dt / this.cell);
    gl.uniform1f(p.u.uDense, DYE_DENSE * dt);
    gl.uniform2f(p.u.uInvArena, 1 / ARENA_W, 1 / ARENA_H);
    gl.uniform1f(p.u.uDt, dt);
    gl.uniform1f(p.u.uDecay, Math.exp(-DYE_DAMP * dt));
    gl.uniform1f(p.u.uWall, 0);
    gl.uniform1f(p.u.uMax, 2.2);
    tri();
    this.dye.swap();

    // 7. motes
    p = P.mote;
    this._pass(p, this.motes.write);
    bindTex(gl, 0, this.motes.read.tex, p.u.uState);
    bindTex(gl, 1, this.vel.read.tex, p.u.uVel);
    gl.uniform2f(p.u.uArena, ARENA_W, ARENA_H);
    gl.uniform1f(p.u.uDt, dt);
    gl.uniform1f(p.u.uTime, this.time % 100);
    tri();
    this.motes.swap();

    if (free) this._issue();
    this.rbTurn ^= 1;
    this.nVel = this.nDye = this.nSrc = 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  _collect() {
    const gl = this.gl;
    const slot = this.pbos[this.rbTurn];
    if (!slot.sync) return true;
    const st = gl.clientWaitSync(slot.sync, 0, 0);
    if (st === gl.TIMEOUT_EXPIRED) return false;      // not ready: leave it for its next turn
    gl.deleteSync(slot.sync);
    slot.sync = null;
    if (st === gl.WAIT_FAILED) return true;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.buf);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.rbBytes);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const b = this.rbBytes, f = this.field, k = 2 * VMAX / 65535;
    for (let i = 0, n = RB_W * RB_H; i < n; i++) {
      const j = i * 4;
      f[i * 2] = (b[j] * 256 + b[j + 1]) * k - VMAX;
      f[i * 2 + 1] = (b[j + 2] * 256 + b[j + 3]) * k - VMAX;
    }
    return true;
  }

  _issue() {
    const gl = this.gl;
    const slot = this.pbos[this.rbTurn];
    const p = this.prog.pack;
    this._pass(p, this.rb);
    bindTex(gl, 0, this.vel.read.tex, p.u.uVel);
    gl.uniform1f(p.u.uMax, VMAX);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.buf);
    gl.readPixels(0, 0, RB_W, RB_H, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    slot.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }
}
