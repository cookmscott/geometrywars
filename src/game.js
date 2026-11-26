// Gameplay: the ship, shots, enemies, pickups, waves and scoring. Everything
// that moves also stirs the fluid, and most things are carried by it.
import { ARENA_W, ARENA_H, PALETTE, TAU, rand, clamp } from './config.js';
import { MESH, drawMesh, drawNumber } from './shapes.js';
import { TYPES, makeEnemy, updateEnemy, drawEnemy } from './enemies.js';

const P_SPEED = 430, P_R = 10;
const DASH_SPEED = 1500, DASH_TIME = 0.16, DASH_CD = 0.95;
const B_SPEED = 1150, B_LIFE = 0.78, B_R = 7;
const MAXP = 4096, PS = 10;
const WAVE_LEN = 22;
const NOVA_REACH = 470;
const CELL = 56, GW = Math.ceil(ARENA_W / CELL), GH = Math.ceil(ARENA_H / CELL);

export const POWERS = {
  spread: { c: [1.0, 0.5, 0.1], label: 'SPREAD', dur: 12 },
  rapid: { c: [1.0, 0.9, 0.2], label: 'RAPID', dur: 12 },
  pierce: { c: [0.2, 0.9, 1.0], label: 'PIERCE', dur: 12 },
  shield: { c: [0.45, 0.6, 1.0], label: 'SHIELD' },
  nova: { c: [1.0, 1.0, 1.0], label: 'NOVA +1' },
};

// [type, first wave, pick weight]
const UNLOCK = [
  ['drifter', 1, 3], ['seeker', 1, 4], ['weaver', 2, 2.5], ['splitter', 3, 2],
  ['skimmer', 4, 2], ['lancer', 5, 1.6], ['pulsar', 6, 0.8], ['maelstrom', 7, 0.5],
];

// Colour roles. Cyan-white is the player's: the ship, its shots, and whatever
// it wants to touch. Enemies take every other hue. Ink is the same hues held
// darker, so value separates the layers and hue names what you are looking at.
const SHIP_COL = [0.55, 0.95, 1.0];
const SHOT_COL = [0.8, 0.97, 1.0];
const SHOT_INK = [0.08, 0.7, 0.9];
const GOOD_COL = [0.75, 1.25, 1.45];

export class Game {
  constructor(deps) {
    this.fluid = deps.fluid;
    this.audio = deps.audio;
    this.input = deps.input;
    this.hud = deps.hud;
    this.best = deps.best || 0;
    this.cam = { x: ARENA_W / 2, y: ARENA_H / 2 };
    this.shakeX = 0; this.shakeY = 0;
    this.fv = { x: 0, y: 0 };
    this.sparks = new Float32Array(MAXP * PS);
    this.nSparks = 0;
    this.gridHead = new Int16Array(GW * GH);
    this.gridNext = new Int16Array(2048);
    this.enemies = []; this.bullets = []; this.drops = []; this.powerups = [];
    this.popups = []; this.rings = [];
    this.reticle = { x: 0, y: 0, show: false };
    this.reset();
  }

  reset() {
    this.t = 0; this.frame = 0;
    this.score = 0; this.mult = 1; this.maxMult = 1; this.kills = 0;
    this.lives = 2; this.bombs = 3;
    this.wave = 1; this.waveT = 0;
    this.budget = 3; this.spawnCd = 1.4; this.powerT = 16; this.stirT = 0;
    this.enemies.length = 0; this.bullets.length = 0; this.drops.length = 0;
    this.powerups.length = 0; this.popups.length = 0; this.rings.length = 0;
    this.nSparks = 0;
    this.shock = null;
    this.over = false; this.slow = 0; this.shake = 0; this.flash = 0;
    this.pickStreak = 0; this.pickT = 0; this.multPulse = 0;
    this.player = {
      x: ARENA_W / 2, y: ARENA_H / 2, vx: 0, vy: 0, aim: Math.PI / 2, roll: 0,
      invuln: 2, dashT: 0, dashCd: 0, ddx: 1, ddy: 0, fireCd: 0.3,
      dead: false, respawnT: 0, shield: false, rapid: 0, spread: 0, pierce: 0,
    };
    this.cam.x = this.player.x; this.cam.y = this.player.y;
  }

  // ---- helpers ------------------------------------------------------------
  addRing(x, y, r, vr, life, c, w) {
    this.rings.push({ x, y, r, vr, life, max: life, c, w });
  }

  sparkBurst(x, y, n, s0, s1, c, life) {
    const S = this.sparks;
    for (let i = 0; i < n && this.nSparks < MAXP; i++) {
      const o = this.nSparks++ * PS;
      const a = rand(TAU), s = rand(s0, s1), l = life * rand(0.5, 1.2);
      S[o] = x; S[o + 1] = y; S[o + 2] = Math.cos(a) * s; S[o + 3] = Math.sin(a) * s;
      S[o + 4] = l; S[o + 5] = l;
      const hot = rand(0.0, 0.35);
      S[o + 6] = c[0] + (1 - c[0]) * hot; S[o + 7] = c[1] + (1 - c[1]) * hot; S[o + 8] = c[2] + (1 - c[2]) * hot;
      S[o + 9] = rand(2.4, 4);
    }
  }

  addScore(pts) {
    this.score += pts;
  }

  randPos(minDist) {
    const p = this.player;
    let x = 0, y = 0;
    for (let i = 0; i < 24; i++) {
      x = rand(60, ARENA_W - 60); y = rand(60, ARENA_H - 60);
      if (Math.hypot(x - p.x, y - p.y) >= minDist) break;
    }
    return [x, y];
  }

  spawn(type, x, y) {
    if (this.enemies.length >= 420) return null;
    const d = TYPES[type];
    const e = makeEnemy(type, clamp(x, d.r + 8, ARENA_W - d.r - 8), clamp(y, d.r + 8, ARENA_H - d.r - 8));
    this.enemies.push(e);
    return e;
  }

  countOf(type) {
    let n = 0;
    for (const e of this.enemies) if (e.type === type && !e.dead) n++;
    return n;
  }

  // ---- update -------------------------------------------------------------
  update(rdt, view) {
    this.frame++;
    let dt = rdt;
    if (this.slow > 0) { this.slow -= rdt * 1.4; dt *= 0.28; }
    this.t += dt;

    if (!this.over) {
      this.updatePlayer(dt, view);
      this.updateSpawner(dt);
    }
    this.updateBullets(dt);
    this.updateEnemies(dt);
    this.collide();
    this.updateShock(dt);
    this.updateDrops(dt);
    this.updateSparks(dt);

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.r += r.vr * dt; r.life -= dt;
      if (r.life <= 0) this.rings.splice(i, 1);
    }
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.y += 34 * dt; p.life -= dt;
      if (p.life <= 0) this.popups.splice(i, 1);
    }

    // a little ambient stirring so the arena never goes completely still
    this.stirT -= dt;
    if (this.stirT <= 0) {
      this.stirT = 0.3;
      this.fluid.addVel(rand(ARENA_W), rand(ARENA_H), rand(90, 160), 0, 0, rand(-26, 26));
    }

    if (this.shake > 0) this.shake = Math.max(0, this.shake - rdt * 2.6);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - rdt * 2.2);
    if (this.multPulse > 0) this.multPulse -= rdt;
    if (this.pickT > 0) { this.pickT -= dt; if (this.pickT <= 0) this.pickStreak = 0; }

    this.updateCamera(rdt, view);
    this.hud.update(this);
    return dt;
  }

  updatePlayer(dt, view) {
    const p = this.player, inp = this.input, fluid = this.fluid;
    if (p.dead) {
      p.respawnT -= dt;
      if (p.respawnT <= 0) {
        if (this.lives < 0) this.over = true; else this.respawn();
      }
      return;
    }

    // aim
    let firing = false;
    if (inp.device === 'pad') {
      this.reticle.show = false;
      if (inp.padFiring) { p.aim = Math.atan2(inp.padAim.y, inp.padAim.x); firing = true; }
    } else {
      // a window can briefly report zero size; never let that reach the camera
      const sw = Math.max(1, window.innerWidth), sh = Math.max(1, window.innerHeight);
      const wx = this.cam.x + (clamp(inp.mouse.x / sw, 0, 1) - 0.5) * view.w;
      const wy = this.cam.y + (0.5 - clamp(inp.mouse.y / sh, 0, 1)) * view.h;
      this.reticle.x = wx; this.reticle.y = wy; this.reticle.show = true;
      const dx = wx - p.x, dy = wy - p.y;
      if (dx * dx + dy * dy > 36) p.aim = Math.atan2(dy, dx);
      firing = inp.autoFire || inp.mouse.down;
    }

    // move and dash
    const mx = inp.move.x, my = inp.move.y;
    if (p.dashT > 0) {
      p.dashT -= dt;
      p.vx = p.ddx * DASH_SPEED; p.vy = p.ddy * DASH_SPEED;
      fluid.addVel(p.x, p.y, 44, p.ddx * 9000 * dt, p.ddy * 9000 * dt);
      fluid.addDye(p.x, p.y, 16, 4 * dt, 9 * dt, 10 * dt);
      this.sparkBurst(p.x, p.y, 2, 40, 160, SHIP_COL, 0.35);
    } else {
      const k = 1 - Math.exp(-14 * dt);
      p.vx += (mx * P_SPEED - p.vx) * k;
      p.vy += (my * P_SPEED - p.vy) * k;
      if (inp.dash && p.dashCd <= 0) {
        const m = Math.hypot(mx, my);
        if (m > 0.2) { p.ddx = mx / m; p.ddy = my / m; } else { p.ddx = Math.cos(p.aim); p.ddy = Math.sin(p.aim); }
        p.dashT = DASH_TIME; p.dashCd = DASH_CD;
        p.invuln = Math.max(p.invuln, DASH_TIME + 0.12);
        this.addRing(p.x, p.y, 10, 420, 0.3, SHIP_COL, 4);
        this.audio.dash();
      }
    }
    p.dashCd -= dt;

    fluid.sample(p.x, p.y, this.fv);
    p.x = clamp(p.x + (p.vx + this.fv.x * 0.3) * dt, P_R + 4, ARENA_W - P_R - 4);
    p.y = clamp(p.y + (p.vy + this.fv.y * 0.3) * dt, P_R + 4, ARENA_H - P_R - 4);

    // bank into sideways motion
    const lat = (-Math.sin(p.aim) * p.vx + Math.cos(p.aim) * p.vy) / P_SPEED;
    p.roll += (clamp(lat, -1, 1) * 0.95 - p.roll) * Math.min(1, 10 * dt);

    // engine wash
    const sp = Math.hypot(p.vx, p.vy);
    if (sp > 40) {
      const bx = p.x - p.vx / sp * 12, by = p.y - p.vy / sp * 12;
      fluid.addVel(bx, by, 18, -p.vx * 2.2 * dt, -p.vy * 2.2 * dt);
      fluid.addDye(bx, by, 8, 0.5 * dt, 2.6 * dt, 3.4 * dt);
    }

    // fire
    p.fireCd -= dt;
    if (firing && p.fireCd <= 0) {
      this.fire();
      p.fireCd = p.rapid > 0 ? 0.058 : 0.105;
    }
    if (p.invuln > 0) p.invuln -= dt;
    if (p.rapid > 0) p.rapid -= dt;
    if (p.spread > 0) p.spread -= dt;
    if (p.pierce > 0) p.pierce -= dt;

    if (inp.bomb) this.useNova();
  }

  fire() {
    const p = this.player;
    const ca = Math.cos(p.aim), sa = Math.sin(p.aim);
    const pierce = p.pierce > 0 ? 3 : 0;
    const add = (ox, oy, ang) => {
      const dx = Math.cos(ang), dy = Math.sin(ang);
      this.bullets.push({ x: p.x + ca * 15 + ox, y: p.y + sa * 15 + oy, dx, dy, vx: dx * B_SPEED, vy: dy * B_SPEED, life: B_LIFE, pierce, last: -1 });
    };
    if (p.spread > 0) {
      for (let i = -2; i <= 2; i++) add(0, 0, p.aim + i * 0.13);
    } else {
      add(-sa * 6, ca * 6, p.aim);
      add(sa * 6, -ca * 6, p.aim);
    }
    this.fluid.addVel(p.x + ca * 18, p.y + sa * 18, 20, ca * 80, sa * 80);
    this.audio.shoot();
  }

  updateBullets(dt) {
    const B = this.bullets, fluid = this.fluid;
    for (let i = B.length - 1; i >= 0; i--) {
      const b = B[i];
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      fluid.addVel(b.x, b.y, 13, b.vx * 0.85 * dt, b.vy * 0.85 * dt);
      fluid.addDye(b.x, b.y, 6, SHOT_INK[0] * 0.7 * dt, SHOT_INK[1] * 0.7 * dt, SHOT_INK[2] * 0.7 * dt);
      const out = b.x < 0 || b.y < 0 || b.x > ARENA_W || b.y > ARENA_H;
      if (out) {
        this.sparkBurst(clamp(b.x, 2, ARENA_W - 2), clamp(b.y, 2, ARENA_H - 2), 3, 60, 220, SHOT_COL, 0.25);
      }
      if (out || b.life <= 0) { B[i] = B[B.length - 1]; B.pop(); }
    }
  }

  updateSpawner(dt) {
    const p = this.player;
    this.waveT += dt;
    if (this.waveT >= WAVE_LEN) {
      this.wave++; this.waveT = 0;
      this.hud.banner('WAVE ' + this.wave);
      this.audio.wave();
      if (this.wave % 5 === 0 && this.lives < 4) { this.lives++; this.hud.toast('EXTRA SHIP'); }
      else if (this.wave % 3 === 0 && this.bombs < 5) { this.bombs++; this.hud.toast('NOVA +1'); }
      if (!p.dead) this.waveEvent();
    }
    if (p.dead) return;

    const cap = Math.min(300, 40 + this.wave * 16);
    this.budget = Math.min(this.budget + dt * (2.0 + this.wave * 0.9), 28 + this.wave * 5);
    this.spawnCd -= dt;
    if (this.spawnCd > 0 || this.enemies.length >= cap) return;
    this.spawnCd = rand(0.35, 1.1) * Math.max(0.45, 1 - this.wave * 0.03);

    // pick an affordable type
    let total = 0;
    const pool = [];
    for (const [type, from, weight] of UNLOCK) {
      if (this.wave < from || TYPES[type].cost > this.budget) continue;
      if (type === 'maelstrom' && this.countOf(type) >= 1 + Math.floor(this.wave / 7)) continue;
      if (type === 'pulsar' && this.countOf(type) >= 2 + Math.floor(this.wave / 5)) continue;
      const w = type === 'drifter' ? Math.max(1, weight - this.wave * 0.15) : weight;
      pool.push([type, w]); total += w;
    }
    if (!pool.length) return;
    let pick = rand(total), type = pool[0][0];
    for (const [t, w] of pool) { if (pick < w) { type = t; break; } pick -= w; }
    const cost = TYPES[type].cost;
    const afford = Math.floor(this.budget / cost);
    const light = cost <= 2.5;

    const roll = Math.random();
    let n = 1;
    if (light && afford >= 8 && this.wave >= 3 && roll < 0.12) {
      // a ring closing around the ship
      n = Math.min(afford, 8 + Math.floor(this.wave / 2), 16);
      const a0 = rand(TAU);
      let made = 0;
      for (let i = 0; i < n; i++) {
        const a = a0 + i / n * TAU;
        const x = p.x + Math.cos(a) * 380, y = p.y + Math.sin(a) * 380;
        if (x < 40 || y < 40 || x > ARENA_W - 40 || y > ARENA_H - 40) continue;
        this.spawn(type, x, y); made++;
      }
      n = made;
    } else if (light && afford >= 6 && this.wave >= 2 && roll < 0.24) {
      // a few from every corner
      const per = Math.min(4, Math.floor(afford / 4));
      n = 0;
      for (const [cx, cy] of [[70, 70], [ARENA_W - 70, 70], [70, ARENA_H - 70], [ARENA_W - 70, ARENA_H - 70]]) {
        if (Math.hypot(cx - p.x, cy - p.y) < 240) continue;
        for (let i = 0; i < per; i++) { this.spawn(type, cx + rand(-40, 40), cy + rand(-40, 40)); n++; }
      }
    } else if (afford >= 4 && cost < 5 && roll < 0.55) {
      // a tight cluster
      n = Math.min(afford, 3 + Math.floor(this.wave / 2), 10);
      const [x, y] = this.randPos(330);
      for (let i = 0; i < n; i++) this.spawn(type, x + rand(-60, 60), y + rand(-60, 60));
    } else {
      const [x, y] = this.randPos(270);
      this.spawn(type, x, y);
      if (cost >= 5) this.audio.heavy();
    }
    this.budget -= n * cost;
  }

  // A set piece at the start of each wave, outside the normal budget.
  waveEvent() {
    const p = this.player, w = this.wave;
    const kind = w % 4;
    if (kind === 2) {
      // a line of drifters pouring in from the far side
      const left = p.x > ARENA_W / 2;
      const n = Math.min(40, 16 + w * 2);
      for (let i = 0; i < n; i++) this.spawn('drifter', left ? rand(50, 150) : ARENA_W - rand(50, 150), 60 + (ARENA_H - 120) * (i + 0.5) / n);
    } else if (kind === 3) {
      // a wall of weavers
      const top = p.y < ARENA_H / 2;
      const n = Math.min(26, 8 + w);
      for (let i = 0; i < n; i++) this.spawn('weaver', 80 + (ARENA_W - 160) * (i + 0.5) / n, top ? ARENA_H - 70 : 70);
    } else if (kind === 0) {
      // encirclement
      const n = Math.min(30, 12 + w);
      const type = w >= 8 ? 'skimmer' : 'seeker';
      for (let i = 0; i < n; i++) {
        const a = i / n * TAU;
        const x = p.x + Math.cos(a) * 430, y = p.y + Math.sin(a) * 430;
        if (x > 40 && y > 40 && x < ARENA_W - 40 && y < ARENA_H - 40) this.spawn(type, x, y);
      }
    } else if (w >= 5) {
      // heavies
      const [x, y] = this.randPos(420);
      this.spawn(w >= 9 ? 'maelstrom' : 'pulsar', x, y);
      for (let i = 0; i < 2 + Math.floor(w / 4); i++) { const [a, b] = this.randPos(360); this.spawn('lancer', a, b); }
      this.audio.heavy();
    }
  }

  updateEnemies(dt) {
    const E = this.enemies, fluid = this.fluid, fv = this.fv;
    const sm = 1 + Math.min(this.wave, 25) * 0.018;
    for (const e of E) {
      if (e.dead) continue;
      if (e.doom >= 0) {
        e.doom -= dt;
        if (e.doom <= 0) { this.kill(e, false); continue; }
      }
      e.rx += e.srx * dt; e.ry += e.sry * dt; e.rz += e.srz * dt;
      if (e.hit > 0) e.hit -= dt;
      if (e.spawnT > 0) { e.spawnT -= dt; continue; }

      updateEnemy(e, dt, this, sm);
      const d = e.d;
      fluid.sample(e.x, e.y, fv);
      e.x += (e.vx + fv.x * d.fluidK) * dt;
      e.y += (e.vy + fv.y * d.fluidK) * dt;
      const lo = d.r + 2;
      if (e.x < lo) { e.x = lo; e.vx = Math.abs(e.vx); e.ang = Math.PI - e.ang; e.bounced = true; }
      else if (e.x > ARENA_W - lo) { e.x = ARENA_W - lo; e.vx = -Math.abs(e.vx); e.ang = Math.PI - e.ang; e.bounced = true; }
      if (e.y < lo) { e.y = lo; e.vy = Math.abs(e.vy); e.ang = -e.ang; e.bounced = true; }
      else if (e.y > ARENA_H - lo) { e.y = ARENA_H - lo; e.vy = -Math.abs(e.vy); e.ang = -e.ang; e.bounced = true; }

      // every other frame, leave a wake
      if (((this.frame + e.id) & 1) === 0) {
        const c = d.color;
        fluid.addVel(e.x, e.y, d.r * 1.5, e.vx * 4 * dt, e.vy * 4 * dt);
        fluid.addDye(e.x, e.y, d.r * 0.7, c[0] * 0.8 * dt, c[1] * 0.8 * dt, c[2] * 0.8 * dt);
      }
    }
    this.separate(dt);
  }

  // Keep enemies from stacking, using a coarse grid.
  separate(dt) {
    const E = this.enemies, head = this.gridHead, next = this.gridNext;
    const n = Math.min(E.length, next.length);
    head.fill(-1);
    for (let i = 0; i < n; i++) {
      const e = E[i];
      e.gx = clamp((e.x / CELL) | 0, 0, GW - 1);
      e.gy = clamp((e.y / CELL) | 0, 0, GH - 1);
      const c = e.gy * GW + e.gx;
      next[i] = head[c]; head[c] = i;
    }
    const k = Math.min(1, 10 * dt);
    for (let i = 0; i < n; i++) {
      const a = E[i];
      if (a.dead) continue;
      for (let gy = Math.max(0, a.gy - 1); gy <= Math.min(GH - 1, a.gy + 1); gy++) {
        for (let gx = Math.max(0, a.gx - 1); gx <= Math.min(GW - 1, a.gx + 1); gx++) {
          for (let j = head[gy * GW + gx]; j >= 0; j = next[j]) {
            if (j <= i) continue;
            const b = E[j];
            if (b.dead) continue;
            const dx = b.x - a.x, dy = b.y - a.y;
            const min = a.d.r + b.d.r;
            const d2 = dx * dx + dy * dy;
            if (d2 >= min * min || d2 < 1e-4) continue;
            const d = Math.sqrt(d2), push = (min - d) * 0.5 * k / d;
            a.x -= dx * push; a.y -= dy * push;
            b.x += dx * push; b.y += dy * push;
          }
        }
      }
    }
  }

  collide() {
    const E = this.enemies, B = this.bullets, p = this.player;
    // shots against enemies
    for (let i = B.length - 1; i >= 0; i--) {
      const b = B[i];
      for (const e of E) {
        if (e.dead || e.id === b.last || e.spawnT > e.d.spawn * 0.5) continue;
        const dx = e.x - b.x, dy = e.y - b.y, rr = e.d.r + B_R;
        if (dx * dx + dy * dy > rr * rr) continue;
        e.hp--;
        e.hit = 0.1;
        this.sparkBurst(b.x, b.y, 4, 80, 300, e.d.color, 0.25);
        if (e.hp <= 0) this.kill(e, true); else this.audio.hit();
        if (b.pierce > 0) { b.pierce--; b.last = e.id; } else { B[i] = B[B.length - 1]; B.pop(); break; }
      }
    }
    // enemies against the ship
    if (p.dead || this.over) return;
    for (const e of E) {
      if (e.dead || e.spawnT > 0) continue;
      const dx = e.x - p.x, dy = e.y - p.y, rr = e.d.r * 0.78 + P_R;
      if (dx * dx + dy * dy > rr * rr) continue;
      if (p.invuln > 0 || p.dashT > 0) continue;
      this.hitPlayer();
      break;
    }
  }

  hitPlayer() {
    const p = this.player;
    if (p.shield) {
      p.shield = false;
      p.invuln = 1.2;
      this.fluid.burst(p.x, p.y, 80, 800, 0.3);
      this.addRing(p.x, p.y, 20, 700, 0.4, POWERS.shield.c, 7);
      for (const e of this.enemies) {
        if (!e.dead && Math.hypot(e.x - p.x, e.y - p.y) < 120) this.kill(e, true);
      }
      this.shake = Math.max(this.shake, 0.5);
      this.audio.pulse();
      this.hud.toast('SHIELD DOWN');
      return;
    }
    this.killPlayer();
  }

  killPlayer() {
    const p = this.player, fluid = this.fluid;
    p.dead = true;
    this.lives--;
    p.respawnT = this.lives < 0 ? 2.0 : 1.5;
    p.rapid = p.spread = p.pierce = 0;
    this.mult = Math.max(1, Math.floor(this.mult / 2));
    this.slow = 1;
    this.shake = 1; this.flash = 0.45;
    this.sparkBurst(p.x, p.y, 160, 80, 900, SHIP_COL, 1.1);
    fluid.burst(p.x, p.y, 110, 900, 0.5);
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * TAU, c = PALETTE[i % PALETTE.length];
      fluid.addDye(p.x + Math.cos(a) * 46, p.y + Math.sin(a) * 46, 38, c[0] * 1.4, c[1] * 1.4, c[2] * 1.4);
      fluid.addVel(p.x + Math.cos(a) * 60, p.y + Math.sin(a) * 60, 50, 0, 0, (i & 1 ? 1 : -1) * 240);
    }
    this.addRing(p.x, p.y, 10, 900, 0.7, SHIP_COL, 9);
    this.addRing(p.x, p.y, 10, 500, 0.9, [1, 1, 1], 6);
    // the blast takes everything with it
    for (const e of this.enemies) e.doom = 0.04 + Math.hypot(e.x - p.x, e.y - p.y) / 1700;
    this.bullets.length = 0;
    this.budget = 0; this.spawnCd = 2.6;
    this.audio.death();
    this.input.rumble(500, 1, 0.8);
  }

  respawn() {
    const p = this.player;
    p.dead = false; p.invuln = 2.6; p.vx = p.vy = 0; p.dashT = 0; p.dashCd = 0; p.fireCd = 0.3;
    this.fluid.burst(p.x, p.y, 70, 500, 0.3);
    this.addRing(p.x, p.y, 200, -520, 0.36, SHIP_COL, 5);
    this.audio.powerup();
  }

  useNova() {
    const p = this.player, fluid = this.fluid;
    if (this.bombs <= 0 || this.shock || p.dead) return;
    this.bombs--;
    this.shock = { x: p.x, y: p.y, r: 20 };
    fluid.burst(p.x, p.y, 130, 1200, 0.5);
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * TAU, c = PALETTE[i % PALETTE.length];
      fluid.addDye(p.x + Math.cos(a) * 62, p.y + Math.sin(a) * 62, 44, c[0] * 1.5, c[1] * 1.5, c[2] * 1.5);
      fluid.addVel(p.x + Math.cos(a) * 90, p.y + Math.sin(a) * 90, 60, 0, 0, (i & 1 ? 1 : -1) * 300);
    }
    this.addRing(p.x, p.y, 20, 1500, NOVA_REACH / 1500 + 0.12, [1, 1, 1], 10);
    this.addRing(p.x, p.y, 10, 1050, 0.5, SHIP_COL, 7);
    this.sparkBurst(p.x, p.y, 90, 300, 1100, [1, 1, 1], 0.6);
    this.shake = 1; this.flash = 0.6;
    p.invuln = Math.max(p.invuln, 0.9);
    this.audio.nova();
    this.input.rumble(350, 1, 0.6);
  }

  updateShock(dt) {
    const s = this.shock;
    if (!s) return;
    s.r += 1500 * dt;
    const r2 = s.r * s.r;
    for (const e of this.enemies) {
      if (e.dead) continue;
      const dx = e.x - s.x, dy = e.y - s.y;
      if (dx * dx + dy * dy < r2) this.kill(e, true, false);
    }
    if (s.r >= NOVA_REACH) this.shock = null;
  }

  kill(e, award, drops = true) {
    if (e.dead) return;
    e.dead = true;
    const d = e.d, c = d.color, fluid = this.fluid;
    if (award) {
      const pts = d.score * this.mult;
      this.addScore(pts);
      this.kills++;
      if (d.popup) this.popups.push({ x: e.x, y: e.y + d.r + 8, text: String(pts), life: 1.2, max: 1.2, c, h: 22 });
      if (drops) {
        for (let i = 0; i < d.drops; i++) {
          this.drops.push({ x: e.x + rand(-8, 8), y: e.y + rand(-8, 8), vx: rand(-90, 90), vy: rand(-90, 90), life: 6.5, rot: rand(TAU) });
        }
        if (this.drops.length > 520) this.drops.splice(0, this.drops.length - 520);
        if (this.powerT <= 0) this.dropPower(e.x, e.y);
      }
      if (e.type === 'splitter') {
        for (let i = 0; i < 3; i++) {
          const a = rand(TAU);
          const s = this.spawn('shard', e.x + Math.cos(a) * 16, e.y + Math.sin(a) * 16);
          if (s) { s.vx = Math.cos(a) * 260; s.vy = Math.sin(a) * 260; }
        }
      }
    }
    this.sparkBurst(e.x, e.y, d.sparks, 110, 380 + d.size * 380, c, 0.45 + d.size * 0.4);
    fluid.burst(e.x, e.y, d.r * 2, d.blast, 0.22 + d.size * 0.15);
    const amt = 1.25 + d.size * 0.5;
    fluid.addDye(e.x, e.y, d.r * 1.5, c[0] * amt, c[1] * amt, c[2] * amt);
    const a = rand(TAU);
    fluid.addVel(e.x, e.y, d.r * 1.8, Math.cos(a) * 110, Math.sin(a) * 110, rand(-190, 190));
    this.addRing(e.x, e.y, d.r * 0.6, 260 + d.size * 380, 0.28 + d.size * 0.2, c, 4 + d.size * 3);
    if (e.type === 'maelstrom') {
      for (let i = 0; i < 8; i++) {
        const b = i / 8 * TAU;
        fluid.addDye(e.x + Math.cos(b) * 50, e.y + Math.sin(b) * 50, 34, c[0] * 1.5, c[1] * 1.5, c[2] * 1.5);
      }
      this.flash = Math.max(this.flash, 0.25);
      this.input.rumble(200, 0.7, 0.4);
    }
    this.shake = Math.min(1, this.shake + 0.05 + d.size * 0.35);
    this.audio.explode(d.size);
  }

  dropPower(x, y) {
    const kinds = ['spread', 'rapid', 'pierce', 'shield'];
    if (this.bombs < 4) kinds.push('nova');
    let kind = kinds[(Math.random() * kinds.length) | 0];
    if (kind === 'shield' && this.player.shield) kind = 'rapid';
    this.powerups.push({ x, y, vx: 0, vy: 0, kind, life: 13, rot: 0 });
    this.powerT = rand(20, 30);
  }

  takePower(kind) {
    const p = this.player, def = POWERS[kind];
    if (kind === 'shield') p.shield = true;
    else if (kind === 'nova') this.bombs = Math.min(5, this.bombs + 1);
    else p[kind] = def.dur;
    this.hud.toast(def.label);
    this.addRing(p.x, p.y, 16, 380, 0.4, def.c, 6);
    this.audio.powerup();
  }

  updateDrops(dt) {
    const p = this.player, fluid = this.fluid, fv = this.fv;
    const alive = !p.dead && !this.over;
    this.powerT -= dt;
    const D = this.drops;
    const drag = Math.exp(-3 * dt);
    for (let i = D.length - 1; i >= 0; i--) {
      const d = D[i];
      d.life -= dt; d.rot += 4 * dt;
      d.vx *= drag; d.vy *= drag;
      let carry = 1, gone = d.life <= 0;
      if (alive) {
        const dx = p.x - d.x, dy = p.y - d.y, dist = Math.hypot(dx, dy) || 1;
        if (dist < 26) {
          gone = true;
          this.mult++;
          if (this.mult > this.maxMult) this.maxMult = this.mult;
          this.multPulse = 0.15;
          this.addScore(10 * this.mult);
          this.audio.pickup(this.pickStreak++);
          this.pickT = 0.8;
        } else if (dist < 160) {
          const pull = 300 + (1 - dist / 160) * 2600;
          d.vx += dx / dist * pull * dt; d.vy += dy / dist * pull * dt;
          carry = dist / 160;
        }
      }
      if (gone) { D[i] = D[D.length - 1]; D.pop(); continue; }
      fluid.sample(d.x, d.y, fv);
      d.x = clamp(d.x + (d.vx + fv.x * carry) * dt, 6, ARENA_W - 6);
      d.y = clamp(d.y + (d.vy + fv.y * carry) * dt, 6, ARENA_H - 6);
    }
    // whirlpools swallow droplets that reach their core
    for (const e of this.enemies) {
      if (e.type !== 'maelstrom' || e.dead || e.spawnT > 0) continue;
      for (let i = D.length - 1; i >= 0; i--) {
        const dx = D[i].x - e.x, dy = D[i].y - e.y;
        if (dx * dx + dy * dy < 500) { D[i] = D[D.length - 1]; D.pop(); }
      }
    }

    const U = this.powerups;
    for (let i = U.length - 1; i >= 0; i--) {
      const u = U[i];
      u.life -= dt; u.rot += 1.8 * dt;
      let gone = u.life <= 0;
      if (alive) {
        const dx = p.x - u.x, dy = p.y - u.y, dist = Math.hypot(dx, dy) || 1;
        if (dist < 34) { gone = true; this.takePower(u.kind); }
        else if (dist < 110) { u.vx += dx / dist * 900 * dt; u.vy += dy / dist * 900 * dt; }
      }
      if (gone) { U.splice(i, 1); continue; }
      u.vx *= drag; u.vy *= drag;
      fluid.sample(u.x, u.y, fv);
      u.x = clamp(u.x + (u.vx + fv.x * 0.5) * dt, 24, ARENA_W - 24);
      u.y = clamp(u.y + (u.vy + fv.y * 0.5) * dt, 24, ARENA_H - 24);
    }

    // drop the dead from the enemy list
    const E = this.enemies;
    let w = 0;
    for (let i = 0; i < E.length; i++) if (!E[i].dead) E[w++] = E[i];
    E.length = w;
  }

  updateSparks(dt) {
    const S = this.sparks, fluid = this.fluid, fv = this.fv;
    const drag = Math.exp(-2.6 * dt);
    for (let i = this.nSparks - 1; i >= 0; i--) {
      const o = i * PS;
      S[o + 4] -= dt;
      if (S[o + 4] <= 0) {
        const l = --this.nSparks * PS;
        if (l !== o) for (let k = 0; k < PS; k++) S[o + k] = S[l + k];
        continue;
      }
      fluid.sample(S[o], S[o + 1], fv);
      S[o + 2] *= drag; S[o + 3] *= drag;
      S[o] += (S[o + 2] + fv.x * 0.85) * dt;
      S[o + 1] += (S[o + 3] + fv.y * 0.85) * dt;
      // skitter off the walls
      if (S[o] < 0) { S[o] = 0; S[o + 2] = Math.abs(S[o + 2]); } else if (S[o] > ARENA_W) { S[o] = ARENA_W; S[o + 2] = -Math.abs(S[o + 2]); }
      if (S[o + 1] < 0) { S[o + 1] = 0; S[o + 3] = Math.abs(S[o + 3]); } else if (S[o + 1] > ARENA_H) { S[o + 1] = ARENA_H; S[o + 3] = -Math.abs(S[o + 3]); }
    }
  }

  updateCamera(rdt, view) {
    const p = this.player, cam = this.cam;
    const lead = this.input.device === 'pad' ? 50 : 0;
    let tx = p.x + Math.cos(p.aim) * lead, ty = p.y + Math.sin(p.aim) * lead;
    if (this.reticle.show && !p.dead) { tx += (this.reticle.x - p.x) * 0.14; ty += (this.reticle.y - p.y) * 0.14; }
    const margin = 70;
    const hx = view.w / 2 - margin, hy = view.h / 2 - margin;
    tx = hx * 2 >= ARENA_W ? ARENA_W / 2 : clamp(tx, hx, ARENA_W - hx);
    ty = hy * 2 >= ARENA_H ? ARENA_H / 2 : clamp(ty, hy, ARENA_H - hy);
    const k = 1 - Math.exp(-6 * rdt);
    cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k;
    const s = this.shake * this.shake * 14;
    this.shakeX = (Math.random() - 0.5) * 2 * s;
    this.shakeY = (Math.random() - 0.5) * 2 * s;
  }

  // ---- draw ---------------------------------------------------------------
  // L: glowing geometry. S: shade pools drawn underneath it, which clear a
  // dark margin in the ink around anything the player has to read.
  draw(L, S) {
    const t = this.t, p = this.player;

    for (const r of this.rings) {
      const k = r.life / r.max, c = r.c;
      if (r.r > 2) L.ring(r.x, r.y, r.r, r.r > 200 ? 56 : 28, r.w, c[0] * k * 1.2, c[1] * k * 1.2, c[2] * k * 1.2, r.r * 0.01);
    }

    // multiplier droplets
    for (const d of this.drops) {
      if (d.life < 1.6 && Math.sin(d.life * 28) < 0) continue;
      const c = Math.cos(d.rot) * 6, s = Math.sin(d.rot) * 6;
      const r = GOOD_COL[0], g = GOOD_COL[1], b = GOOD_COL[2];
      S.glow(d.x, d.y, 17, 0.75, 0.75, 0.75);
      L.seg(d.x - c, d.y - s, d.x - s * 0.55, d.y + c * 0.55, 2.6, r, g, b);
      L.seg(d.x - s * 0.55, d.y + c * 0.55, d.x + c, d.y + s, 2.6, r, g, b);
      L.seg(d.x + c, d.y + s, d.x + s * 0.55, d.y - c * 0.55, 2.6, r, g, b);
      L.seg(d.x + s * 0.55, d.y - c * 0.55, d.x - c, d.y - s, 2.6, r, g, b);
    }

    for (const u of this.powerups) this.drawPower(L, S, u, t);
    for (const e of this.enemies) {
      if (e.dead) continue;
      const k = (e.spawnT > 0 ? 1 - e.spawnT / e.d.spawn : 1) * 0.94;
      S.glow(e.x, e.y, e.d.r * 3.1, k, k, k);
      drawEnemy(L, e, t);
    }

    for (const b of this.bullets) {
      const len = b.pierce > 0 ? 30 : 16, k = b.pierce > 0 ? 2.1 : 1.6;
      S.seg(b.x, b.y, b.x - b.dx * len, b.y - b.dy * len, 13, 0.6, 0.6, 0.6);
      L.seg(b.x, b.y, b.x - b.dx * len, b.y - b.dy * len, b.pierce > 0 ? 6.5 : 5, SHOT_COL[0] * k, SHOT_COL[1] * k, SHOT_COL[2] * k);
    }

    if (!p.dead && !this.over) {
      const blink = p.invuln > 0 && p.dashT <= 0 && Math.sin(t * 34) < -0.2;
      const k = blink ? 0.3 : 1.5;
      S.glow(p.x, p.y, 52, 0.9, 0.9, 0.9);
      drawMesh(L, MESH.ship, p.x, p.y, 17, p.roll, 0, p.aim, SHIP_COL[0] * k, SHIP_COL[1] * k, SHIP_COL[2] * k, 4.6);
      L.glow(p.x, p.y, 34, 0.12 * k, 0.3 * k, 0.4 * k);
      const sp = Math.hypot(p.vx, p.vy);
      if (sp > 60) {
        const f = Math.min(1, sp / P_SPEED) * (0.8 + 0.2 * Math.sin(t * 60));
        const ex = p.x - Math.cos(p.aim) * 9, ey = p.y - Math.sin(p.aim) * 9;
        L.seg(ex, ey, ex - p.vx / sp * 16 * f, ey - p.vy / sp * 16 * f, 5, 0.4 * f, 1.1 * f, 1.6 * f);
      }
      if (p.shield) {
        const c = POWERS.shield.c;
        L.ring(p.x, p.y, 26, 6, 3.4, c[0] * 1.3, c[1] * 1.3, c[2] * 1.3, t * 1.5);
      }
      if (p.dashCd <= 0) L.ring(p.x, p.y, 21, 3, 1.8, 0.2, 0.5, 0.6, -t * 2.4);
    }

    // sparks
    const Q = this.sparks;
    for (let i = 0; i < this.nSparks; i++) {
      const o = i * PS, k = Q[o + 4] / Q[o + 5];
      const vx = Q[o + 2], vy = Q[o + 3], sp = Math.hypot(vx, vy) + 1e-3;
      const len = Math.min(22, Math.max(2, sp * 0.035));
      L.seg(Q[o], Q[o + 1], Q[o] - vx / sp * len, Q[o + 1] - vy / sp * len, Q[o + 9], Q[o + 6] * k * 1.4, Q[o + 7] * k * 1.4, Q[o + 8] * k * 1.4);
    }

    for (const q of this.popups) {
      const k = Math.min(1, q.life / (q.max * 0.5));
      drawNumber(L, q.text, q.x, q.y, q.h, (0.5 + q.c[0] * 0.8) * k, (0.5 + q.c[1] * 0.8) * k, (0.5 + q.c[2] * 0.8) * k, 2.6);
    }

    if (this.reticle.show && !p.dead && !this.over) {
      const x = this.reticle.x, y = this.reticle.y;
      S.glow(x, y, 20, 0.7, 0.7, 0.7);
      L.ring(x, y, 9, 4, 2.2, 0.9, 1.3, 1.4, t * 1.2);
      L.glow(x, y, 4, 1.2, 1.5, 1.6);
    }
  }

  drawPower(L, S, u, t) {
    if (u.life < 2.5 && Math.sin(u.life * 22) < 0) return;
    const x = u.x, y = u.y;
    // always the player's cyan-white, whatever is inside: it is a thing to grab
    const r = GOOD_COL[0], g = GOOD_COL[1], b = GOOD_COL[2];
    S.glow(x, y, 50, 0.9, 0.9, 0.9);
    L.ring(x, y, 20 + Math.sin(t * 5) * 1.5, 16, 3.4, r, g, b, u.rot);
    L.ring(x, y, 26 + Math.sin(t * 5) * 1.5, 16, 1.8, r * 0.5, g * 0.5, b * 0.5, -u.rot);
    L.glow(x, y, 46, 0.12, 0.3, 0.38);
    if (u.kind === 'spread') {
      for (let i = -1; i <= 1; i++) { const a = Math.PI / 2 + i * 0.5; L.seg(x, y - 9, x + Math.cos(a) * 18, y - 9 + Math.sin(a) * 18, 2.8, r, g, b); }
    } else if (u.kind === 'rapid') {
      for (const oy of [-6, 3]) { L.seg(x - 8, y + oy, x, y + oy + 7, 2.8, r, g, b); L.seg(x, y + oy + 7, x + 8, y + oy, 2.8, r, g, b); }
    } else if (u.kind === 'pierce') {
      L.seg(x, y - 11, x, y + 11, 2.8, r, g, b); L.seg(x - 6, y + 5, x, y + 11, 2.8, r, g, b); L.seg(x + 6, y + 5, x, y + 11, 2.8, r, g, b);
    } else if (u.kind === 'shield') {
      L.ring(x, y, 10, 6, 2.8, r, g, b, t);
    } else {
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 4 + t; L.seg(x - Math.cos(a) * 11, y - Math.sin(a) * 11, x + Math.cos(a) * 11, y + Math.sin(a) * 11, 2.4, r, g, b); }
    }
  }
}

// The arena wall: drawn by the game and the title screen alike.
export function drawArena(L, t, c) {
  const k = 0.75 + 0.1 * Math.sin(t * 1.3);
  const r = c[0] * k, g = c[1] * k, b = c[2] * k;
  L.seg(0, 0, ARENA_W, 0, 6, r, g, b);
  L.seg(ARENA_W, 0, ARENA_W, ARENA_H, 6, r, g, b);
  L.seg(ARENA_W, ARENA_H, 0, ARENA_H, 6, r, g, b);
  L.seg(0, ARENA_H, 0, 0, 6, r, g, b);
  // corner brackets
  const o = 16, n = 90;
  for (const [x, y, sx, sy] of [[0, 0, 1, 1], [ARENA_W, 0, -1, 1], [0, ARENA_H, 1, -1], [ARENA_W, ARENA_H, -1, -1]]) {
    L.seg(x - sx * o, y - sy * o, x + sx * n, y - sy * o, 4, r * 0.6, g * 0.6, b * 0.6);
    L.seg(x - sx * o, y - sy * o, x - sx * o, y + sy * n, 4, r * 0.6, g * 0.6, b * 0.6);
  }
}
