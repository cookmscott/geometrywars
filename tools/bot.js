// Dev-only autopilot for playtesting. Load the game with ?dev=1, then in the
// console:  await import('/tools/bot.js')
// It steers away from nearby enemies, aims at the nearest one, picks up
// droplets, dashes out of trouble and fires a nova when swamped. With no guns
// (Slipstream) it flies laps instead, so chasers cross its wake.
const cw = window.cw;
const bot = (window.bot = { on: true, frames: 0, t0: performance.now(), err: null, deaths: 0 });

window.addEventListener('error', (e) => { bot.err = `${e.message} @${e.filename}:${e.lineno}`; });
window.addEventListener('unhandledrejection', (e) => { bot.err = 'rejection: ' + e.reason; });

bot.think = function think() {
  bot.frames++;
  if (!bot.on || cw.state !== 'playing') return;
  const g = cw.game, p = g.player, inp = cw.input;
  let best = null, bd = 1e9, ax = 0, ay = 0;
  for (const e of g.enemies) {
    const dx = e.x - p.x, dy = e.y - p.y, d = Math.hypot(dx, dy) || 1;
    if (d < bd) { bd = d; best = e; }
    if (d < 240) { ax -= dx / d * (240 - d); ay -= dy / d * (240 - d); }
  }
  let dd = 1e9, drop = null;
  for (const d of g.drops) {
    const q = Math.hypot(d.x - p.x, d.y - p.y);
    if (q < dd) { dd = q; drop = d; }
  }
  if (drop && bd > 150) { ax += (drop.x - p.x) / dd * 120; ay += (drop.y - p.y) / dd * 120; }
  ax += (800 - p.x) * 0.15; ay += (500 - p.y) * 0.15;
  if (!g.mode.guns) {
    // Slipstream: kiting never kills anything. Fly laps round the middle so
    // whatever is chasing has to cut across the wake.
    const cx = p.x - 800, cy = p.y - 500, r = Math.hypot(cx, cy) || 1;
    ax = -cy / r * 200 + cx / r * (260 - r) * 1.5; ay = cx / r * 200 + cy / r * (260 - r) * 1.5;
    for (const e of g.enemies) {
      const dx = e.x - p.x, dy = e.y - p.y, d = Math.hypot(dx, dy) || 1;
      if (d < 110) { ax -= dx / d * (110 - d) * 6; ay -= dy / d * (110 - d) * 6; }
    }
  }
  inp.keys.clear();
  if (ax > 20) inp.keys.add('KeyD');
  if (ax < -20) inp.keys.add('KeyA');
  if (ay > 20) inp.keys.add('KeyW');
  if (ay < -20) inp.keys.add('KeyS');
  inp.device = 'kbm';
  if (best) {
    const vw = innerWidth, vh = innerHeight, aspect = vw / vh;
    const vh2 = aspect >= 1.25 ? 720 : 900 / aspect, vw2 = aspect >= 1.25 ? 720 * aspect : 900;
    inp.mouse.x = ((best.x - g.cam.x) / vw2 + 0.5) * vw;
    inp.mouse.y = (0.5 - (best.y - g.cam.y) / vh2) * vh;
  }
  if (bd < 60 && p.dashCd <= 0) inp.pressed.add('Space');
  if (g.enemies.length > 45 && bd < 120 && !g.shock) inp.pressed.add('KeyE');
};

// Drives itself from rAF unless bot.manual is set (then cw.step() calls think).
(function loop() {
  requestAnimationFrame(loop);
  if (!bot.manual) bot.think();
})();

export default bot;
