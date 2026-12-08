// Guardians: the three bosses that close every fifth wave in Surge. Each one is
// an ordinary entry in the enemy list (so shots, missiles, arcs and the wake all
// work on it) with its own steering and drawing here.
//
//   PRISM     blooms rings of spores, then lines up and charges
//   UNDERTOW  a great whirlpool that drags the arena in, then blows it all out
//   BINARY    two bodies joined by a lethal tether; kill one and the other hunts
import { ARENA_W, ARENA_H, TAU, rand, clamp } from './config.js';
import { MESH, drawMesh } from './shapes.js';

export const BOSS_ORDER = ['prism', 'undertow', 'binary'];
export const BOSS_NAME = { prism: 'THE PRISM', undertow: 'THE UNDERTOW', binary: 'THE BINARY' };

// below this share of its health a guardian speeds up
const RAGE = { prism: 0.45, undertow: 0.4, node: 0 };

function steer(e, tx, ty, rate, dt) {
  const k = Math.min(1, rate * dt);
  e.vx += (tx - e.vx) * k;
  e.vy += (ty - e.vy) * k;
}

function turnToward(a, target, maxStep) {
  const d = Math.atan2(Math.sin(target - a), Math.cos(target - a));
  return a + Math.max(-maxStep, Math.min(maxStep, d));
}

function spit(g, x, y, ang, sp, life = 5.5) {
  const e = g.spawn('spore', x, y);
  if (!e) return;
  e.ang = ang; e.sp = sp; e.doom = life;
  e.vx = Math.cos(ang) * sp; e.vy = Math.sin(ang) * sp;
}

function ringOfSpores(g, e, n, sp, a0 = rand(TAU)) {
  for (let i = 0; i < n; i++) {
    const a = a0 + i / n * TAU;
    spit(g, e.x + Math.cos(a) * (e.d.r + 6), e.y + Math.sin(a) * (e.d.r + 6), a, sp);
  }
}

// tier: 1 for the first guardian, 2 for the second, and so on for ever.
export function spawnBoss(g, tier) {
  const key = BOSS_ORDER[(tier - 1) % BOSS_ORDER.length];
  const loop = Math.floor((tier - 1) / BOSS_ORDER.length);
  const hpK = 1 + 0.3 * (tier - 1);
  const [x, y] = g.randPos(460);
  const parts = [];
  if (key === 'binary') {
    const a = rand(TAU);
    for (const s of [1, -1]) {
      const e = g.spawn('node', x + Math.cos(a) * 150 * s, y + Math.sin(a) * 150 * s);
      if (e) parts.push(e);
    }
  } else {
    const e = g.spawn(key, x, y);
    if (e) parts.push(e);
  }
  let max = 0;
  for (const e of parts) {
    e.hp = e.maxHp = Math.round(e.d.hp * hpK);
    e.tier = tier; e.loop = loop;
    e.state = 0; e.st = 1.6; e.next = 1; e.extra = 0; e.spitT = 1.5; e.stun = 0;
    e.srx = 0.5 * e.side; e.sry = 0.7; e.srz = 0.3;
    max += e.hp;
  }
  const b = {
    key, name: BOSS_NAME[key], parts, max, tier, loop, clean: true, t: 0,
    cx: clamp(x, 200, ARENA_W - 200), cy: clamp(y, 200, ARENA_H - 200),
    ang: 0, rad: 150, dir: 1, phase: 0, beamT: 2.6, beam: 0,
  };
  if (key === 'binary' && parts.length === 2) b.ang = Math.atan2(parts[0].y - b.cy, parts[0].x - b.cx);
  return b;
}

export function bossHp(b) {
  let hp = 0;
  for (const e of b.parts) if (!e.dead) hp += Math.max(0, e.hp);
  return hp;
}

// ---- steering ---------------------------------------------------------------
export function updateBoss(e, dt, g) {
  const p = g.player;
  let dx = p.x - e.x, dy = p.y - e.y;
  const dist = Math.hypot(dx, dy) || 1;
  dx /= dist; dy /= dist;
  const chase = p.dead ? 0 : 1;
  if (e.stun > 0) {
    // thrown back by the ship's death blast: hold off while it re-forms
    e.stun -= dt;
    steer(e, -dx * 90, -dy * 90, 3, dt);
    if (e.type !== 'undertow') { e.state = 0; e.st = Math.max(e.st, 0.8); }
    return;
  }
  if (e.type === 'prism') prism(e, dt, g, dx, dy, chase);
  else if (e.type === 'undertow') undertow(e, dt, g, dx, dy, chase);
  else node(e, dt, g, dx, dy, dist, chase);
}

function prism(e, dt, g, dx, dy, chase) {
  const fluid = g.fluid, c = e.d.color;
  const rage = e.hp < e.maxHp * RAGE.prism;
  const pace = (rage ? 0.68 : 1) / (1 + e.loop * 0.18);
  const toPlayer = Math.atan2(dy, dx);
  e.st -= dt;
  // the second ring of an enraged bloom
  if (e.extra > 0 && (e.extra -= dt) <= 0) ringOfSpores(g, e, 10 + 2 * Math.min(e.tier, 4), 205 + e.tier * 8, e.ang + 0.3);

  if (e.state === 0) {                    // close in
    steer(e, dx * 72 * chase, dy * 72 * chase, 2, dt);
    if (e.st <= 0 && chase) {
      e.state = e.next; e.st = e.next === 1 ? 0.9 : 1.0;
      e.ang = toPlayer;
      g.audio.charge();
    }
  } else if (e.state === 1) {             // gather, then bloom
    steer(e, 0, 0, 5, dt);
    fluid.addSource(e.x, e.y, 90, -fluid.srcStrength(90, 220));
    if (e.st <= 0) {
      const n = 10 + 2 * Math.min(e.tier, 4) + (rage ? 4 : 0);
      e.ang = rand(TAU);
      ringOfSpores(g, e, n, 160 + e.tier * 8, e.ang);
      if (rage) e.extra = 0.38;
      fluid.burst(e.x, e.y, 110, 700, 0.3);
      fluid.addDye(e.x, e.y, 60, c[0] * 1.3, c[1] * 1.3, c[2] * 1.3);
      g.addRing(e.x, e.y, 30, 760, 0.45, c, 7);
      g.audio.pulse();
      e.state = 0; e.st = 2.3 * pace; e.next = 2;
    }
  } else if (e.state === 2) {             // line up
    steer(e, 0, 0, 6, dt);
    // tracks the ship, then commits for the last quarter second
    if (e.st > 0.25) e.ang = turnToward(e.ang, toPlayer, 5 * dt);
    if (e.st <= 0) {
      e.state = 3; e.st = 1.0; e.cx = Math.cos(e.ang); e.cy = Math.sin(e.ang); e.bounced = false;
      g.audio.heavy();
    }
  } else if (e.state === 3) {             // charge
    const sp = 760 + (rage ? 120 : 0);
    e.vx = e.cx * sp; e.vy = e.cy * sp;
    fluid.addVel(e.x, e.y, 60, e.cx * 7000 * dt, e.cy * 7000 * dt);
    fluid.addDye(e.x, e.y, 26, c[0] * 6 * dt, c[1] * 6 * dt, c[2] * 6 * dt);
    if (e.bounced) {
      // it hits the wall hard and throws splinters back the way it came
      const back = Math.atan2(-e.cy, -e.cx);
      const n = 5 + Math.min(e.tier, 4);
      for (let i = 0; i < n; i++) spit(g, e.x, e.y, back + (i - (n - 1) / 2) * 0.32, 200);
      fluid.burst(e.x, e.y, 120, 900, 0.3);
      g.addRing(e.x, e.y, 30, 700, 0.4, c, 7);
      g.shake = Math.min(1, g.shake + 0.5);
      g.audio.explode(0.8);
      g.input.rumble(180, 0.8, 0.4);
    }
    if (e.st <= 0 || e.bounced) { e.state = 4; e.st = 0.9 * pace; }
  } else {                                // recover
    steer(e, 0, 0, 5, dt);
    if (e.st <= 0) { e.state = 0; e.st = 1.9 * pace; e.next = 1; }
  }
}

function undertow(e, dt, g, dx, dy, chase) {
  const fluid = g.fluid, c = e.d.color;
  const rage = e.hp < e.maxHp * RAGE.undertow;
  e.t += dt;
  e.st -= dt;
  steer(e, dx * (34 + e.loop * 8) * chase, dy * (34 + e.loop * 8) * chase, 1.2, dt);
  // the pull: wider and harder than a maelstrom's, slack just before it blows
  const pull = e.state === 1 ? 0.25 : 1;
  fluid.addVel(e.x, e.y, 210, 0, 0, e.side * 3200 * dt);
  fluid.addSource(e.x, e.y, 130, -fluid.srcStrength(130, 270) * pull);
  const a = e.t * 2.1 * e.side;
  fluid.addDye(e.x + Math.cos(a) * 84, e.y + Math.sin(a) * 84, 14, c[0] * 1.1 * dt, c[1] * 1.1 * dt, c[2] * 1.1 * dt);

  if (e.state === 0) {                    // inhale: debris is pulled in from the rim
    e.spitT -= dt;
    if (e.spitT <= 0 && chase) {
      e.spitT = rage ? 0.85 : 1.35;
      const type = rage ? 'seeker' : 'drifter';
      if (g.countOf('drifter') + g.countOf('seeker') < 16 + e.tier * 2) {
        const b = rand(TAU);
        g.spawn(type, e.x + Math.cos(b) * 340, e.y + Math.sin(b) * 340);
      }
    }
    if (e.st <= 0 && chase) { e.state = 1; e.st = 1.1; g.audio.charge(); }
  } else if (e.st <= 0) {                 // exhale: everything goes out at once
    fluid.burst(e.x, e.y, 170, 1500, 0.45);
    for (let i = 0; i < 10; i++) {
      const b = i / 10 * TAU;
      fluid.addDye(e.x + Math.cos(b) * 70, e.y + Math.sin(b) * 70, 34, c[0] * 0.9, c[1] * 0.9, c[2] * 0.9);
    }
    ringOfSpores(g, e, 12 + 2 * Math.min(e.tier, 5) + (rage ? 4 : 0), 190);
    g.addRing(e.x, e.y, 40, 1100, 0.5, c, 9);
    g.addRing(e.x, e.y, 30, 700, 0.6, [1, 1, 1], 5);
    g.shake = Math.min(1, g.shake + 0.6);
    g.flash = Math.max(g.flash, 0.2);
    g.audio.pulse(); g.audio.heavy();
    g.input.rumble(260, 0.9, 0.5);
    e.side = -e.side;
    e.state = 0; e.st = (rage ? 3.3 : 4.6) / (1 + e.loop * 0.15); e.spitT = 0.8;
  }
}

function node(e, dt, g, dx, dy, dist, chase) {
  const b = g.boss, fluid = g.fluid, c = e.d.color;
  const other = b && b.parts.find((o) => o !== e);
  if (other && !other.dead) {
    // tethered: ride the orbit the pair's controller lays out
    if (e.tx !== undefined) {
      let vx = (e.tx - e.x) * 6, vy = (e.ty - e.y) * 6;
      const m = Math.hypot(vx, vy);
      if (m > 640) { vx *= 640 / m; vy *= 640 / m; }
      steer(e, vx, vy, 10, dt);
    }
    return;
  }
  // alone: it hunts in short, fast charges and sheds spores where it stops
  const toPlayer = Math.atan2(dy, dx);
  e.st -= dt;
  if (e.state === 0) {
    steer(e, dx * 120 * chase, dy * 120 * chase, 3, dt);
    e.ang = turnToward(e.ang, toPlayer, 5 * dt);
    if (e.st <= 0 && chase) { e.state = 1; e.st = 0.6; g.audio.charge(); }
  } else if (e.state === 1) {
    steer(e, 0, 0, 8, dt);
    if (e.st > 0.18) e.ang = turnToward(e.ang, toPlayer, 7 * dt);
    if (e.st <= 0) { e.state = 2; e.st = 0.75; e.cx = Math.cos(e.ang); e.cy = Math.sin(e.ang); e.bounced = false; }
  } else if (e.state === 2) {
    e.vx = e.cx * 860; e.vy = e.cy * 860;
    fluid.addVel(e.x, e.y, 40, e.cx * 6000 * dt, e.cy * 6000 * dt);
    fluid.addDye(e.x, e.y, 16, c[0] * 6 * dt, c[1] * 6 * dt, c[2] * 6 * dt);
    if (e.st <= 0 || e.bounced) {
      e.state = 3; e.st = 0.55;
      ringOfSpores(g, e, 8 + Math.min(e.tier, 4), 170);
      fluid.burst(e.x, e.y, 80, 600, 0.25);
      g.addRing(e.x, e.y, 20, 600, 0.35, c, 6);
      g.audio.pulse();
    }
  } else {
    steer(e, 0, 0, 5, dt);
    if (e.st <= 0) { e.state = 0; e.st = rand(0.5, 0.9); }
  }
}

function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

// Whatever a guardian does that is bigger than one body: the Binary's orbit
// and the tether between its halves.
export function updateBossCtl(g, dt) {
  const b = g.boss;
  if (!b) return;
  b.t += dt;
  if (b.key !== 'binary' || b.parts.length < 2) return;
  const [A, B] = b.parts, p = g.player;
  if (A.dead || B.dead) {
    if (b.beam !== -1) {
      // the tether snaps; the survivor starts hunting
      b.beam = -1;
      const s = A.dead ? B : A;
      s.state = 0; s.st = 1.0; s.stun = 0; s.lone = true;
      g.hud.toast('TETHER BROKEN');
    }
    return;
  }
  if (A.spawnT > 0 || A.stun > 0) { b.beam = 0; b.phase = 0; b.beamT = Math.max(b.beamT, 1.2); return; }

  const chase = p.dead ? 0 : 1;
  const dx = p.x - b.cx, dy = p.y - b.cy, d = Math.hypot(dx, dy) || 1;
  const sp = (60 + b.loop * 12) * chase;
  b.cx = clamp(b.cx + dx / d * sp * dt, 150, ARENA_W - 150);
  b.cy = clamp(b.cy + dy / d * sp * dt, 150, ARENA_H - 150);
  b.ang += b.dir * (0.8 + 0.08 * Math.min(b.tier, 6)) * dt;
  b.rad = 195 + 95 * Math.sin(b.t * 0.55);
  A.tx = b.cx + Math.cos(b.ang) * b.rad; A.ty = b.cy + Math.sin(b.ang) * b.rad;
  B.tx = b.cx - Math.cos(b.ang) * b.rad; B.ty = b.cy - Math.sin(b.ang) * b.rad;

  // tether cycle: dark, warning flicker, live
  b.beamT -= dt;
  if (b.beamT <= 0) {
    b.phase = (b.phase + 1) % 3;
    b.beamT = [2.0, 1.0, 3.2][b.phase];
    if (b.phase === 1) g.audio.charge();
    if (b.phase === 0 && chase) {
      // as the tether drops, each half throws a fan at the ship and the orbit turns over
      b.dir = -b.dir;
      for (const e of b.parts) {
        const a = Math.atan2(p.y - e.y, p.x - e.x);
        for (let i = -2; i <= 2; i++) spit(g, e.x + Math.cos(a) * 30, e.y + Math.sin(a) * 30, a + i * 0.2, 210);
      }
      g.audio.pulse();
    }
  }
  b.beam = b.phase === 2 ? 1 : b.phase === 1 ? 0.5 : 0;
  if (b.beam === 1) {
    const c = A.d.color;
    for (let i = 1; i < 6; i++) {
      const f = i / 6;
      g.fluid.addDye(A.x + (B.x - A.x) * f, A.y + (B.y - A.y) * f, 10, c[0] * 3 * dt, c[1] * 3 * dt, c[2] * 3 * dt);
    }
    // a dash carries the ship through it
    if (chase && p.invuln <= 0 && p.dashT <= 0 && distToSeg(p.x, p.y, A.x, A.y, B.x, B.y) < 13) g.hitPlayer();
  }
}

// ---- drawing ----------------------------------------------------------------
export function drawBoss(L, S, e, t) {
  const d = e.d, x = e.x, y = e.y;
  let r = d.color[0], g = d.color[1], b = d.color[2];
  const k = e.spawnT > 0 ? 1 - e.spawnT / d.spawn : 1;
  if (e.spawnT > 0) {
    const q = k * 0.9;
    L.ring(x, y, d.r * (1 + 3.4 * (1 - k)), 14, 4, r * q, g * q, b * q, t * 2);
    L.ring(x, y, d.r * (1 + 5.2 * (1 - k)), 18, 2.4, r * q * 0.5, g * q * 0.5, b * q * 0.5, -t * 1.4);
  }
  if (e.hp < e.maxHp * RAGE[e.type]) {
    const f = 0.25 * (0.5 + 0.5 * Math.sin(t * 16));
    r += (1.5 - r) * f; g += (1.5 - g) * f; b += (1.5 - b) * f;
  }
  if (e.hit > 0) {
    const f = Math.min(1, e.hit / 0.1) * 0.4;      // gentler than the small fry: it is hit constantly
    r += (1.7 - r) * f; g += (1.7 - g) * f; b += (1.7 - b) * f;
  }
  const bright = (0.3 + 0.7 * k) * 1.25;
  const s = d.scale * (0.15 + 0.85 * k * k);

  if (e.type === 'prism') {
    drawMesh(L, MESH.dodeca, x, y, s, e.rx, e.ry, e.rz, r * bright, g * bright, b * bright, 5);
    drawMesh(L, MESH.icosa, x, y, s * 0.56, -e.rx * 1.6, -e.ry * 1.4, e.rz, bright, 0.8 * bright, 0.9 * bright, 3.6);
    L.glow(x, y, d.r * 2.6, r * 0.32 * k, g * 0.32 * k, b * 0.32 * k);
    if (e.spawnT <= 0 && e.state === 1) {
      const c = 1 - e.st / 0.9;
      L.ring(x, y, d.r * (4 - 2.7 * c), 20, 3.6, r * c, g * c, b * c, -t * 3);
      L.ring(x, y, d.r * (5.4 - 4 * c), 20, 2, r * c * 0.5, g * c * 0.5, b * c * 0.5, t * 2);
    } else if (e.spawnT <= 0 && e.state === 2) {
      const f = (0.3 + 0.25 * Math.sin(t * 50)) * (1.15 - e.st);
      const cx = Math.cos(e.ang), cy = Math.sin(e.ang);
      L.seg(x + cx * 60, y + cy * 60, x + cx * 1300, y + cy * 1300, 5, r * f, g * f, b * f);
      L.seg(x - cy * 30 + cx * 60, y + cx * 30 + cy * 60, x - cy * 30 + cx * 1300, y + cx * 30 + cy * 1300, 2, r * f * 0.5, g * f * 0.5, b * f * 0.5);
      L.seg(x + cy * 30 + cx * 60, y - cx * 30 + cy * 60, x + cy * 30 + cx * 1300, y - cx * 30 + cy * 1300, 2, r * f * 0.5, g * f * 0.5, b * f * 0.5);
    }
  } else if (e.type === 'undertow') {
    const hole = e.spawnT <= 0 ? Math.min(1, e.t / 1.2) : 0;
    const hold = e.spawnT <= 0 && e.state === 1 ? 1 - e.st / 1.1 : 0;
    // the body sinks into the dark; the rim carries the colour
    if (hole > 0) {
      S.glow(x, y, 210, hole * 0.6, hole * 0.6, hole * 0.6);
      S.glow(x, y, 120, hole, hole, hole);
      S.glow(x, y, 84, hole, hole, hole);
    }
    const v = 1 - 0.8 * hole;
    drawMesh(L, MESH.icosa, x, y, s, e.rx, e.ry, e.rz, r * bright * v, g * bright * v, b * bright * v, 5);
    drawMesh(L, MESH.octa, x, y, s * 0.42, -e.rx * 2, -e.ry * 2, e.rz, 1.3 * bright * (v + hold), 0.8 * bright * (v + hold), 1.5 * bright * (v + hold), 3.6);
    const pulse = 0.5 + 0.5 * Math.sin(t * 3);
    const h = hole * (1.1 + 0.25 * pulse) + hold * 0.9;
    L.ring(x, y, 70, 34, 4, r * h + hold * 0.6, g * h + hold * 0.6, b * h + hold * 0.6, -e.t * 2 * e.side);
    L.ring(x, y, 80, 34, 2, r * h * 0.45, g * h * 0.45, b * h * 0.45, e.t * 2.8 * e.side);
    L.ring(x, y, 168 + pulse * 12, 30, 2.6, r * 0.24 * k, g * 0.24 * k, b * 0.24 * k, e.t * 1.2 * e.side);
    L.ring(x, y, 250 + pulse * 16, 36, 1.8, r * 0.12 * k, g * 0.12 * k, b * 0.12 * k, -e.t * 0.8 * e.side);
    if (hold > 0) L.ring(x, y, 70 + (1 - hold) * 220, 30, 3, hold, hold, hold, t * 4);
  } else {
    drawMesh(L, MESH.stella, x, y, s, e.rx, e.ry, e.rz, r * bright, g * bright, b * bright, 4.8);
    drawMesh(L, MESH.octa, x, y, s * 0.4, -e.rx * 2, e.rz, -e.ry, bright * 1.2, bright, 0.7 * bright, 3.2);
    L.glow(x, y, d.r * 2.8, r * 0.32 * k, g * 0.32 * k, b * 0.32 * k);
    if (e.lone && e.state === 1) {
      const f = (0.3 + 0.25 * Math.sin(t * 50)) * (1 - e.st / 0.6);
      const cx = Math.cos(e.ang), cy = Math.sin(e.ang);
      L.seg(x + cx * 40, y + cy * 40, x + cx * 900, y + cy * 900, 4, r * f, g * f, b * f);
    }
  }
}

export function drawBossCtl(L, S, g, t) {
  const b = g.boss;
  if (!b || b.key !== 'binary' || b.parts.length < 2 || b.beam <= 0) return;
  const [A, B] = b.parts;
  if (A.dead || B.dead) return;
  const c = A.d.color;
  if (b.beam < 1) {
    // warning: a thin line that stutters, brightening as it arms
    if (Math.sin(t * 46) < 0) return;
    const f = 0.25 + 0.5 * (1 - b.beamT);
    L.seg(A.x, A.y, B.x, B.y, 2, c[0] * f, c[1] * f, c[2] * f);
    return;
  }
  const f = 1.5 + 0.4 * Math.sin(t * 60);
  S.seg(A.x, A.y, B.x, B.y, 26, 0.7, 0.7, 0.7);
  L.seg(A.x, A.y, B.x, B.y, 7, c[0] * f, c[1] * f, c[2] * f);
  L.seg(A.x, A.y, B.x, B.y, 2.4, 1.6, 1.5, 1.3);
  // knots of light running along it
  const dx = B.x - A.x, dy = B.y - A.y;
  for (let i = 0; i < 4; i++) {
    const u = (t * 0.9 + i / 4) % 1;
    L.glow(A.x + dx * u, A.y + dy * u, 20, c[0] * 0.6, c[1] * 0.6, c[2] * 0.6);
  }
}
