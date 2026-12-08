// Enemy roster: stats, steering and drawing. Movement here is each enemy's own
// intent; the game adds the fluid's push on top (scaled by fluidK).
import { TAU, rand } from './config.js';
import { MESH, drawMesh } from './shapes.js';

// Hues are spread round the wheel but skip cyan: cyan and white belong to
// the player and to things the player wants (droplets, power-ups).
export const TYPES = {
  // light fodder that wanders and gets thrown around by every current
  drifter: { mesh: 'tetra', r: 13, scale: 17, hp: 1, score: 25, cost: 1, fluidK: 1.25, color: [0.25, 1.0, 0.35], drops: 1, sparks: 9, blast: 240, spawn: 0.6, size: 0.2 },
  // homes straight in
  seeker: { mesh: 'octa', r: 14, scale: 17, hp: 1, score: 50, cost: 1.5, fluidK: 0.8, color: [1.0, 0.2, 0.8], drops: 1, sparks: 11, blast: 280, spawn: 0.6, size: 0.25 },
  // closes in on a sine path
  weaver: { mesh: 'anti', r: 14, scale: 17, hp: 1, score: 75, cost: 2, fluidK: 0.7, color: [1.0, 0.85, 0.1], drops: 1, sparks: 11, blast: 280, spawn: 0.6, size: 0.25 },
  // sidesteps incoming shots
  skimmer: { mesh: 'bipyr', r: 13, scale: 19, hp: 1, score: 100, cost: 2.5, fluidK: 0.85, color: [0.7, 1.0, 0.1], drops: 2, sparks: 12, blast: 280, spawn: 0.6, size: 0.25 },
  // tough, bursts into shards
  splitter: { mesh: 'cube', r: 19, scale: 20, hp: 3, score: 100, cost: 3, fluidK: 0.55, color: [1.0, 0.45, 0.08], drops: 2, sparks: 16, blast: 340, spawn: 0.7, size: 0.4 },
  shard: { mesh: 'cube', r: 9, scale: 8, hp: 1, score: 40, cost: 0.7, fluidK: 1.1, color: [1.0, 0.4, 0.06], drops: 1, sparks: 6, blast: 180, spawn: 0.25, size: 0.12 },
  // stalks, aims, then charges through, dragging a jet behind it
  lancer: { mesh: 'spike', r: 14, scale: 23, hp: 2, score: 150, cost: 3, fluidK: 0.35, color: [1.0, 0.12, 0.2], drops: 2, sparks: 14, blast: 320, spawn: 0.7, size: 0.35 },
  // keeps its distance and thumps the fluid with pressure pulses
  pulsar: { mesh: 'stella', r: 20, scale: 25, hp: 5, score: 300, cost: 5, fluidK: 0.4, color: [0.35, 0.45, 1.0], drops: 4, sparks: 24, blast: 460, spawn: 0.9, size: 0.6, popup: true },
  // a slow heavy whirlpool that drags everything into orbit
  maelstrom: { mesh: 'icosa', r: 30, scale: 36, hp: 14, score: 500, cost: 8, fluidK: 0.12, color: [0.7, 0.3, 1.0], drops: 7, sparks: 44, blast: 760, spawn: 1.1, size: 1, popup: true },
  // what guardians throw: flies straight, rides the currents, pops after a few seconds
  spore: { mesh: 'tetra', r: 9, scale: 11, hp: 1, score: 5, cost: 99, fluidK: 0.9, color: [1.0, 0.62, 0.78], drops: 0, sparks: 5, blast: 120, spawn: 0.12, size: 0.08 },
  // guardians: one arrives every fifth wave in Surge. Their steering lives in bosses.js.
  prism: { boss: true, mesh: 'dodeca', r: 44, scale: 54, hp: 230, score: 5000, cost: 99, fluidK: 0.06, color: [1.0, 0.5, 0.72], drops: 0, sparks: 90, blast: 1100, spawn: 1.6, size: 1.6, popup: true },
  undertow: { boss: true, mesh: 'icosa', r: 46, scale: 58, hp: 290, score: 7500, cost: 99, fluidK: 0, color: [0.82, 0.32, 1.0], drops: 0, sparks: 110, blast: 1300, spawn: 1.8, size: 1.8, popup: true },
  node: { boss: true, mesh: 'stella', r: 28, scale: 38, hp: 130, score: 4000, cost: 99, fluidK: 0.05, color: [1.0, 0.72, 0.25], drops: 0, sparks: 70, blast: 900, spawn: 1.5, size: 1.3, popup: true },
};

let nextId = 1;

export function makeEnemy(type, x, y) {
  const d = TYPES[type];
  return {
    type, d, id: nextId++, x, y, vx: 0, vy: 0, hp: d.hp,
    spawnT: d.spawn, hit: 0, dead: false, doom: -1,
    rx: rand(TAU), ry: rand(TAU), rz: rand(TAU),
    srx: rand(-2.2, 2.2), sry: rand(-2.2, 2.2), srz: rand(-1.2, 1.2),
    t: rand(0.6), phase: rand(TAU), side: Math.random() < 0.5 ? -1 : 1,
    ang: rand(TAU), state: 0, st: rand(0.8, 1.8), cx: 1, cy: 0, bounced: false, sp: 150, maxHp: d.hp,
  };
}

function steer(e, tx, ty, rate, dt) {
  const k = Math.min(1, rate * dt);
  e.vx += (tx - e.vx) * k;
  e.vy += (ty - e.vy) * k;
}

function turnToward(a, target, maxStep) {
  const d = Math.atan2(Math.sin(target - a), Math.cos(target - a));
  return a + Math.max(-maxStep, Math.min(maxStep, d));
}

// sm: speed multiplier that creeps up with the wave number.
export function updateEnemy(e, dt, g, sm) {
  const p = g.player;
  let dx = p.x - e.x, dy = p.y - e.y;
  const dist = Math.hypot(dx, dy) || 1;
  dx /= dist; dy /= dist;
  const chase = p.dead ? 0 : 1;
  const fluid = g.fluid;

  switch (e.type) {
    case 'drifter': {
      e.ang += (Math.random() - 0.5) * 5 * dt;
      e.ang = turnToward(e.ang, Math.atan2(dy, dx), 0.4 * dt * chase);
      steer(e, Math.cos(e.ang) * 74 * sm, Math.sin(e.ang) * 74 * sm, 3, dt);
      break;
    }
    case 'seeker':
      steer(e, dx * 168 * sm * chase, dy * 168 * sm * chase, 3.4, dt);
      break;
    case 'weaver': {
      e.t += dt;
      const lat = Math.cos(e.t * 3.6 + e.phase) * 235;
      steer(e, (dx * 150 * sm - dy * lat) * chase, (dy * 150 * sm + dx * lat) * chase, 8, dt);
      break;
    }
    case 'skimmer': {
      let tx = dx * 195 * sm * chase, ty = dy * 195 * sm * chase;
      let ax = 0, ay = 0;
      for (const b of g.bullets) {
        const rx = e.x - b.x, ry = e.y - b.y;
        if (rx * rx + ry * ry > 16900) continue;
        if (rx * b.dx + ry * b.dy < 0) continue;       // already past
        const perp = -rx * b.dy + ry * b.dx;
        if (perp > 46 || perp < -46) continue;
        const s = perp >= 0 ? 1 : -1;
        ax -= b.dy * s; ay += b.dx * s;
      }
      if (ax || ay) {
        const m = Math.hypot(ax, ay);
        tx += ax / m * 340; ty += ay / m * 340;
      }
      steer(e, tx, ty, 9, dt);
      break;
    }
    case 'splitter':
      steer(e, dx * 105 * sm * chase, dy * 105 * sm * chase, 2.5, dt);
      break;
    case 'shard': {
      const a = 0.95 * e.side, c = Math.cos(a), s = Math.sin(a);
      steer(e, (dx * c - dy * s) * 250 * sm * chase, (dx * s + dy * c) * 250 * sm * chase, 5, dt);
      break;
    }
    case 'lancer': {
      e.st -= dt;
      const toPlayer = Math.atan2(dy, dx);
      if (e.state === 0) {                // stalk
        steer(e, dx * 70 * chase, dy * 70 * chase, 3, dt);
        e.ang = turnToward(e.ang, toPlayer, 4 * dt);
        if (e.st <= 0 && dist < 780 && chase) { e.state = 1; e.st = 0.75; g.audio.charge(); }
      } else if (e.state === 1) {         // aim
        steer(e, 0, 0, 8, dt);
        e.ang = turnToward(e.ang, toPlayer, 7 * dt);
        if (e.st <= 0) { e.state = 2; e.st = 0.85; e.cx = Math.cos(e.ang); e.cy = Math.sin(e.ang); e.bounced = false; }
      } else if (e.state === 2) {         // charge
        e.vx = e.cx * 940; e.vy = e.cy * 940;
        fluid.addVel(e.x, e.y, 30, e.cx * 5200 * dt, e.cy * 5200 * dt);
        fluid.addDye(e.x, e.y, 11, 6 * dt, 0.9 * dt, 1.2 * dt);
        if (e.st <= 0 || e.bounced) { e.state = 3; e.st = 0.6; }
      } else {                            // recover
        steer(e, 0, 0, 5, dt);
        if (e.st <= 0) { e.state = 0; e.st = rand(1.2, 2.4); }
      }
      e.rz = e.ang;
      e.ry = 0;
      break;
    }
    case 'pulsar': {
      e.t += dt;
      let want = 0;
      if (dist > 330) want = 115; else if (dist < 230) want = -90;
      steer(e, (dx * want - dy * 60 * e.side) * chase, (dy * want + dx * 60 * e.side) * chase, 2.5, dt);
      if (e.t >= 3.1) {
        e.t = 0;
        fluid.burst(e.x, e.y, 95, 640, 0.32);
        const c = e.d.color;
        for (let i = 0; i < 8; i++) {
          const a = i / 8 * TAU;
          fluid.addDye(e.x + Math.cos(a) * 34, e.y + Math.sin(a) * 34, 16, c[0] * 0.7, c[1] * 0.7, c[2] * 0.7);
        }
        g.addRing(e.x, e.y, 24, 820, 0.42, c, 6);
        g.audio.pulse();
      }
      break;
    }
    case 'spore':
      steer(e, Math.cos(e.ang) * e.sp, Math.sin(e.ang) * e.sp, 4, dt);
      break;
    case 'maelstrom': {
      e.t += dt;
      steer(e, dx * 44 * chase, dy * 44 * chase, 1.5, dt);
      fluid.addVel(e.x, e.y, 130, 0, 0, e.side * 2300 * dt);
      fluid.addSource(e.x, e.y, 80, -fluid.srcStrength(80, 150));
      // it bleeds violet while it forms, then mostly just swallows
      const a = e.t * 2.4 * e.side, c = e.d.color, m = 3 * dt * Math.max(0.3, 1 - e.t / 0.9);
      fluid.addDye(e.x + Math.cos(a) * 46, e.y + Math.sin(a) * 46, 13, c[0] * m, c[1] * m, c[2] * m);
      break;
    }
  }
}

export function drawEnemy(L, e, t) {
  const d = e.d;
  let r = d.color[0], g = d.color[1], b = d.color[2];
  const k = e.spawnT > 0 ? 1 - e.spawnT / d.spawn : 1;      // 0 -> 1 while warping in
  if (e.spawnT > 0) {
    const q = k * 0.9;
    L.ring(e.x, e.y, d.r * (1 + 2.8 * (1 - k)), 10, 3, r * q, g * q, b * q, t * 2 + e.phase);
  }
  // a formed black hole: the body goes dark and only its rim burns
  const hole = e.type === 'maelstrom' && e.spawnT <= 0 ? Math.min(1, e.t / 0.9) : 0;
  if (hole > 0) { const v = 1 - 0.82 * hole; r *= v; g *= v; b *= v; }
  if (e.hit > 0) {
    const f = Math.min(1, e.hit / 0.1);
    r += (1.7 - r) * f; g += (1.7 - g) * f; b += (1.7 - b) * f;
  }
  const bright = (0.3 + 0.7 * k) * 1.2;
  let s = d.scale * (0.15 + 0.85 * k * k);
  const mesh = MESH[d.mesh];

  if (e.type === 'pulsar' && e.spawnT <= 0) {
    const charge = Math.max(0, (e.t - 2.3) / 0.8);
    s *= 1 + charge * 0.35 * (0.6 + 0.4 * Math.sin(t * 40));
    if (charge > 0) L.ring(e.x, e.y, d.r * (3.2 - charge * 2), 14, 3, r * charge, g * charge, b * charge, -t * 3);
  }

  drawMesh(L, mesh, e.x, e.y, s, e.rx, e.ry, e.rz, r * bright, g * bright, b * bright, 4.4);
  if (!hole) L.glow(e.x, e.y, d.r * 2.7, r * 0.3 * k, g * 0.3 * k, b * 0.3 * k);

  if (e.type === 'splitter') {
    drawMesh(L, MESH.cube, e.x, e.y, s * 0.45, -e.rx * 1.7, e.rz, -e.ry * 1.3, r * bright * 0.8, g * bright * 0.8, b * bright * 0.8, 3.2);
  } else if (e.type === 'shard') {
    // a hostile fragment, never a pickup: a spinning saw-tooth of three
    // blades around the little cube, in the splitter's orange
    const a = t * 9 * e.side, q = bright * 0.9;
    for (let i = 0; i < 3; i++) {
      const b0 = a + i * TAU / 3, b1 = b0 + 0.9;
      L.seg(e.x + Math.cos(b0) * 15, e.y + Math.sin(b0) * 15, e.x + Math.cos(b1) * 8, e.y + Math.sin(b1) * 8, 2.4, r * q, g * q, b * q);
    }
  } else if (e.type === 'maelstrom') {
    const c = 0.25 + 0.75 * (1 - hole);
    drawMesh(L, MESH.octa, e.x, e.y, s * 0.46, -e.rx * 2, -e.ry * 2, e.rz, 1.3 * bright * c, 0.8 * bright * c, 1.5 * bright * c, 3.6);
    const pulse = 0.5 + 0.5 * Math.sin(t * 3 + e.phase);
    const dc = d.color;
    L.ring(e.x, e.y, 92 + pulse * 8, 22, 2.6, dc[0] * 0.22 * k, dc[1] * 0.22 * k, dc[2] * 0.22 * k, e.t * 1.4 * e.side);
    if (hole > 0) {
      // the event horizon: a hot violet rim around the dark core
      const h = hole * (1.1 + 0.25 * pulse);
      L.ring(e.x, e.y, 44, 28, 3.2, dc[0] * h, dc[1] * h, dc[2] * h, -e.t * 2.2 * e.side);
      L.ring(e.x, e.y, 50, 28, 1.6, dc[0] * h * 0.45, dc[1] * h * 0.45, dc[2] * h * 0.45, e.t * 3 * e.side);
    }
  } else if (e.type === 'lancer' && e.state === 1) {
    // telegraph the charge line
    const f = (0.25 + 0.2 * Math.sin(t * 50)) * (1 - e.st / 0.75);
    const cx = Math.cos(e.ang), cy = Math.sin(e.ang);
    L.seg(e.x + cx * 26, e.y + cy * 26, e.x + cx * 820, e.y + cy * 820, 3, r * f, g * f, b * f);
  }
}
