// CHROMAWAKE: boot, the frame loop, and the screens around the game.
import { ARENA_W, ARENA_H, VIEW_H, QUALITY, QUALITY_ORDER, PALETTE, rand, clamp } from './config.js';
import { createContext } from './gl.js';
import { Fluid } from './fluid.js';
import { Renderer } from './render.js';
import { Game, drawArena } from './game.js';
import { MESH, drawMesh } from './shapes.js';
import { Input } from './input.js';
import { AudioEngine } from './audio.js';
import { Hud } from './hud.js';
import { Menu } from './ui.js';
import { MODES, MODE_ORDER, MEDALS, loadStore, saveStore, bestOf, fileRun, newMedals } from './meta.js';

const DEV = new URLSearchParams(location.search).has('dev');
const fmt = (n) => n.toLocaleString('en-US');
const SHAKE = ['OFF', 'LOW', 'FULL'];

const store = loadStore();
const save = () => saveStore(store);

function div(cls, text) {
  const e = document.createElement('div');
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function clock(sec) {
  const s = Math.floor(sec);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function fatal(msg) {
  const el = document.getElementById('fatal');
  el.textContent = msg;
  el.classList.remove('hidden');
}

// The lower of the player's own setting and the level Patch asks for.
function qualityName() {
  const mine = QUALITY_ORDER.indexOf(store.quality);
  const host = QUALITY_ORDER.indexOf(window.patch?.quality ?? 'high');
  return QUALITY_ORDER[Math.max(0, Math.min(mine < 0 ? 2 : mine, host < 0 ? 2 : host))];
}

const canvas = document.getElementById('gl');
const { gl, reason } = createContext(canvas);
if (!gl) fatal(reason + ' CHROMAWAKE needs a browser with WebGL2.');
else start();

function start() {
  let qName = qualityName();
  const fluid = new Fluid(gl, QUALITY[qName]);
  const renderer = new Renderer(gl, fluid, QUALITY[qName]);
  const L = renderer.lines, S = renderer.shades;
  const input = new Input(canvas);
  const audio = new AudioEngine();
  const hud = new Hud();
  const menu = new Menu(document.getElementById('menu'), audio);
  const opts = { shake: store.shake / 2 };
  const game = new Game({ fluid, audio, input, hud, opts, best: bestOf(store, store.mode) });

  input.autoFire = store.autoFire;
  input.onGesture = () => audio.unlock();
  audio.setVolumes(store.music / 10, store.sfx / 10);

  const view = { w: 1280, h: VIEW_H };
  const wide = { w: 1280, h: VIEW_H };
  const cam = { x: ARENA_W / 2, y: ARENA_H / 2 };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * QUALITY[qName].scale;
    const w = Math.max(2, Math.round(window.innerWidth * dpr));
    const h = Math.max(2, Math.round(window.innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    renderer.resize(w, h);
    const aspect = w / h;
    if (aspect >= 1.25) { view.h = VIEW_H; view.w = VIEW_H * aspect; } else { view.w = 900; view.h = 900 / aspect; }
    // the title screen pulls back to show the whole arena
    const zoom = Math.max((ARENA_W + 160) / view.w, (ARENA_H + 160) / view.h);
    wide.w = view.w * zoom; wide.h = view.h * zoom;
  }

  function applyQuality() {
    const q = qualityName();
    if (q === qName) return;
    qName = q;
    fluid.setQuality(QUALITY[q]);
    renderer.setQuality(QUALITY[q]);
  }
  window.patch?.addEventListener?.('qualitychange', applyQuality);

  // ---- screens ------------------------------------------------------------
  let state = 'title';
  let titleT = 0;

  function setState(s) {
    state = s;
    document.body.classList.toggle('playing', s === 'playing');
    hud.show(s === 'playing' || s === 'paused');
    audio.setMuffled(s === 'paused');
    input.clear();
  }

  const hint = () => (input.device === 'pad'
    ? 'D-pad to move · Bottom button to select · Right button to go back'
    : 'Arrows to move · Enter or click to select · Esc to go back');

  let reopen = null;

  function titleScreen(sel = 0) {
    setState('title');
    reopen = titleScreen;
    menu.show({
      soft: true,
      logo: 'CHROMAWAKE',
      sub: 'Stir the ink. Ride the wake. Break the geometry.',
      items: [
        { label: 'PLAY', action: () => modeScreen() },
        { label: 'RECORDS', action: () => recordsScreen(store.mode) },
        { label: 'MEDALS', action: () => medalsScreen() },
        { label: 'SETTINGS', action: () => settingsScreen(() => titleScreen(3)) },
        { label: 'HOW TO PLAY', action: () => helpScreen(() => titleScreen(4)) },
      ],
      foot: hint(),
    }, sel);
  }

  function modeScreen(sel = MODE_ORDER.indexOf(store.mode)) {
    reopen = modeScreen;
    const back = () => titleScreen(0);
    menu.show({
      title: 'CHOOSE A MODE', dim: true, back,
      items: [
        ...MODE_ORDER.map((id) => {
          const best = bestOf(store, id);
          return { label: MODES[id].name, desc: MODES[id].blurb, tag: best ? 'BEST ' + fmt(best) : '', action: () => startGame(id) };
        }),
        { label: 'BACK', action: back },
      ],
      foot: hint(),
    }, Math.max(0, sel));
  }

  function recordsScreen(id, sel = 0) {
    reopen = (i) => recordsScreen(id, i);
    const back = () => titleScreen(1);
    const body = div('');
    const table = div('table');
    const rows = store.records[id] || [];
    if (!rows.length) table.append(div('trow empty', 'No runs yet'));
    rows.forEach((r, i) => {
      const row = div('trow' + (i === 0 ? ' first' : ''));
      const score = document.createElement('b');
      score.textContent = fmt(r.score);
      row.append(div('', String(i + 1)), score, div('', r.wave ? 'WAVE ' + r.wave : ''), div('', r.mult ? '×' + r.mult : ''));
      table.append(row);
    });
    const life = store.life, stats = div('stats');
    for (const [k, v] of [
      ['RUNS', fmt(life.runs)], ['DESTROYED', fmt(life.kills)], ['GUARDIANS BROKEN', fmt(life.guardians)],
      ['TOP MULTIPLIER', '×' + fmt(life.mult)], ['TIME IN THE INK', clock(life.time)],
    ]) {
      const row = div('stat'), b = document.createElement('b'), l = document.createElement('span');
      l.textContent = k; b.textContent = v;
      row.append(l, b);
      stats.append(row);
    }
    body.append(table, stats);
    menu.show({
      title: 'RECORDS', dim: true, back, body,
      items: [
        {
          label: 'MODE', value: () => MODES[id].name,
          change: (d) => {
            const n = MODE_ORDER.length;
            recordsScreen(MODE_ORDER[(MODE_ORDER.indexOf(id) + d + n) % n], 0);
          },
        },
        { label: 'BACK', action: back },
      ],
      foot: hint(),
    }, sel);
  }

  function medalsScreen() {
    reopen = medalsScreen;
    const back = () => titleScreen(2);
    const grid = div('medals');
    let got = 0;
    for (const m of MEDALS) {
      const has = !!store.medals[m.id];
      if (has) got++;
      const card = div('medal-card' + (has ? ' got' : ''));
      const b = document.createElement('b'), d = document.createElement('span');
      b.textContent = m.name; d.textContent = m.desc;
      card.append(b, d);
      grid.append(card);
    }
    menu.show({
      title: 'MEDALS', dim: true, wide: true, back, body: grid,
      sub: got + ' of ' + MEDALS.length + ' earned',
      items: [{ label: 'BACK', action: back }],
    });
  }

  function settingsScreen(back, sel = 0) {
    reopen = (i) => settingsScreen(back, i);
    const step = (key) => (d) => {
      store[key] = clamp(store[key] + d, 0, 10);
      audio.setVolumes(store.music / 10, store.sfx / 10);
      save();
    };
    menu.show({
      title: 'SETTINGS', dim: true, back,
      items: [
        { label: 'MUSIC', value: () => String(store.music), change: step('music') },
        { label: 'EFFECTS', value: () => String(store.sfx), change: step('sfx') },
        {
          label: 'DETAIL', value: () => store.quality.toUpperCase(),
          change: (d) => {
            const n = QUALITY_ORDER.length;
            store.quality = QUALITY_ORDER[(QUALITY_ORDER.indexOf(store.quality) + d + n) % n];
            save(); applyQuality();
          },
        },
        {
          label: 'AUTO-FIRE', value: () => (store.autoFire ? 'ON' : 'OFF'),
          change: () => { store.autoFire = !store.autoFire; input.autoFire = store.autoFire; save(); },
        },
        {
          label: 'SCREEN SHAKE', value: () => SHAKE[store.shake],
          change: (d) => { store.shake = (store.shake + d + 3) % 3; opts.shake = store.shake / 2; save(); },
        },
        {
          label: 'FLASHES', value: () => (store.flash ? 'FULL' : 'REDUCED'),
          change: () => { store.flash = !store.flash; save(); },
        },
        { label: 'BACK', action: back },
      ],
      foot: hint(),
    }, sel);
  }

  function helpScreen(back) {
    reopen = () => helpScreen(back);
    const pad = input.device === 'pad';
    menu.show({
      title: 'HOW TO PLAY', dim: true, back,
      sub: 'Everything here floats in the same fluid. Your shots, your dash and every blast push it around, and the currents carry enemies, spores and droplets with them.',
      lines: pad ? [
        ['MOVE', 'Left stick'],
        ['AIM + FIRE', 'Right stick'],
        ['DASH', 'Left trigger or bottom button'],
        ['NOVA', 'Right trigger or left button'],
        ['PAUSE', 'Start'],
      ] : [
        ['MOVE', 'W A S D'],
        ['AIM', 'Mouse'],
        ['FIRE', store.autoFire ? 'Automatic' : 'Hold left button'],
        ['DASH', 'Space or Shift'],
        ['NOVA', 'Right button or E'],
        ['PAUSE', 'Esc or P'],
      ],
      items: [{ label: 'BACK', action: back }],
      foot: 'Anything cyan-white is yours to grab: droplets raise your multiplier, and dying halves it. Dash is brief invulnerability, and carries you through a guardian\'s tether. A nova clears the screen around you and wounds a guardian.',
    });
  }

  function pauseScreen(sel = 0) {
    reopen = pauseScreen;
    menu.show({
      title: 'PAUSED', dim: true, back: resume,
      items: [
        { label: 'RESUME', action: resume },
        { label: 'RESTART', action: () => startGame() },
        { label: 'SETTINGS', action: () => settingsScreen(() => pauseScreen(2)) },
        { label: 'HOW TO PLAY', action: () => helpScreen(() => pauseScreen(3)) },
        { label: 'QUIT TO TITLE', action: () => titleScreen(0) },
      ],
      foot: hint(),
    }, sel);
  }

  let runMedals = [];

  function startGame(id) {
    if (id && MODES[id]) { store.mode = id; save(); }
    const mode = MODES[store.mode];
    game.reset(mode);
    game.best = bestOf(store, mode.id);
    runMedals = [];
    hud.cache = {};
    menu.hide();
    setState('playing');
    hud.banner(mode.id === 'surge' ? 'WAVE 1' : mode.name);
    // the first few runs of a mode open with how it works
    const seen = store.runs[mode.id] || 0;
    if (seen < 3) {
      const pad = input.device === 'pad';
      const basics = pad ? 'Left stick moves · Right stick aims · Left trigger dashes · Right trigger novas'
        : 'WASD moves · Mouse aims · Space dashes · E or right-click novas';
      hud.hint(store.life.runs === 0 ? basics : mode.hint);
    }
    audio.unlock();
    input.requestLock();
  }

  // Medals land as they are earned; the run's haul is listed again at the end.
  function checkMedals() {
    const got = newMedals(store, game);
    if (!got.length) return;
    runMedals.push(...got);
    save();
    hud.medal(got.map((m) => m.name).join(' · '));
    audio.medal();
  }

  function pause() {
    if (state !== 'playing') return;
    input.releaseLock();
    setState('paused');
    pauseScreen();
  }

  function resume() {
    if (state !== 'paused') return;
    menu.hide();
    setState('playing');
    input.requestLock();
  }

  function gameOver() {
    checkMedals();
    const place = fileRun(store, game);
    save();
    input.releaseLock();
    setState('gameover');
    gameOverScreen(place);
  }

  function gameOverScreen(place, sel = 0) {
    reopen = (i) => gameOverScreen(place, i);
    const mode = game.mode, newBest = place === 1;
    const stats = [
      ['SCORE', fmt(game.score), newBest],
      ['BEST', fmt(bestOf(store, mode.id))],
    ];
    if (!mode.time) stats.push(['WAVE', String(game.wave)]);
    stats.push(['DESTROYED', fmt(game.kills)], ['TOP MULTIPLIER', '×' + game.maxMult]);
    if (mode.bosses) stats.push(['GUARDIANS BROKEN', String(game.run.guardians.length)]);
    if (mode.time) stats.push(['SHIPS LOST', String(game.run.deaths)]); else stats.push(['TIME', clock(game.time)]);
    const body = runMedals.length ? div('earned', 'MEDALS EARNED\n' + runMedals.map((m) => m.name).join(' · ')) : null;
    if (body) body.style.whiteSpace = 'pre-line';
    menu.show({
      title: game.endReason === 'time' ? 'TIME' : 'GAME OVER', dim: true, body,
      sub: mode.name + (newBest ? ' · New best score' : place ? ' · Number ' + place + ' on your table' : ''),
      stats,
      items: [
        { label: 'PLAY AGAIN', action: () => startGame() },
        { label: 'CHANGE MODE', action: () => modeScreen() },
        { label: 'TITLE', action: () => titleScreen(0) },
      ],
      back: () => titleScreen(0),
      foot: hint(),
    }, sel);
  }

  if (!DEV) {
    window.addEventListener('blur', pause);
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  }
  canvas.addEventListener('click', () => { if (state === 'playing') input.requestLock(); });

  // ---- title screen backdrop -------------------------------------------------
  const stir = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];
  let burstT = 1.5;

  function attract(dt, t) {
    for (let i = 0; i < 3; i++) {
      const fa = 0.31 + i * 0.07, fb = 0.27 + i * 0.05;
      const a = t * fa + i * 2.1, b = t * fb + i * 1.3;
      const x = ARENA_W * (0.5 + 0.4 * Math.sin(a)), y = ARENA_H * (0.5 + 0.38 * Math.sin(b));
      const vx = ARENA_W * 0.4 * Math.cos(a) * fa, vy = ARENA_H * 0.38 * Math.cos(b) * fb;
      const c = PALETTE[(i * 2 + Math.floor(t / 7)) % PALETTE.length];
      fluid.addVel(x, y, 46, vx * 7 * dt, vy * 7 * dt);
      fluid.addDye(x, y, 22, c[0] * 7 * dt, c[1] * 7 * dt, c[2] * 7 * dt);
      stir[i].x = x; stir[i].y = y; stir[i].c = c;
    }
    burstT -= dt;
    if (burstT <= 0) {
      burstT = rand(1.4, 3);
      const x = rand(220, ARENA_W - 220), y = rand(180, ARENA_H - 180);
      const c = PALETTE[(Math.random() * PALETTE.length) | 0];
      fluid.burst(x, y, 50, 420, 0.3);
      fluid.addDye(x, y, 34, c[0] * 1.5, c[1] * 1.5, c[2] * 1.5);
      fluid.addVel(x, y, 70, 0, 0, rand(-280, 280));
    }
  }

  const STIR_MESH = [MESH.octa, MESH.stella, MESH.anti];
  function drawAttract(t) {
    const cx = ARENA_W / 2, cy = ARENA_H / 2;
    drawMesh(L, MESH.icosa, cx, cy, 300, t * 0.11, t * 0.17, t * 0.05, 0.08, 0.42, 0.52, 5);
    drawMesh(L, MESH.dodeca, cx, cy, 170, -t * 0.2, t * 0.13, -t * 0.09, 0.42, 0.1, 0.34, 4.5);
    for (let i = 0; i < 3; i++) {
      const s = stir[i], c = s.c || PALETTE[0];
      S.glow(s.x, s.y, 70, 0.85, 0.85, 0.85);
      drawMesh(L, STIR_MESH[i], s.x, s.y, 24, t * 1.3 + i, t * 0.9, t * 0.4, c[0] * 1.4, c[1] * 1.4, c[2] * 1.4, 4.5);
      L.glow(s.x, s.y, 60, c[0] * 0.3, c[1] * 0.3, c[2] * 0.3);
    }
    drawArena(L, t, PALETTE[0]);
  }

  // ---- frame loop -----------------------------------------------------------
  const wall = [PALETTE[0][0], PALETTE[0][1], PALETTE[0][2]];
  let last = performance.now(), time = 0, device = input.device;

  function frame(now) {
    requestAnimationFrame(frame);
    tick(now);
  }

  function tick(now) {
    const rdt = clamp((now - last) / 1000, 0.001, 0.05);
    last = now;
    time += rdt;
    resize();
    input.update();
    audio.tick();
    L.clear();
    S.clear();
    renderer.top.lines.clear();
    renderer.top.shades.clear();

    if (input.device !== device) {
      device = input.device;
      if (menu.open && reopen) reopen(menu.sel);
    }
    if (state === 'playing' && (input.lockLost || input.pause)) pause();
    input.lockLost = false;

    let simDt = rdt, v = view;
    let cx = game.cam.x + game.shakeX, cy = game.cam.y + game.shakeY;
    renderer.flash = 0;

    if (state === 'title') {
      titleT += rdt;
      attract(rdt, titleT);
      menu.handle(input);
      drawAttract(titleT);
      v = wide;
      cx = cam.x + Math.sin(titleT * 0.13) * 30; cy = cam.y + Math.cos(titleT * 0.11) * 20;
      audio.intensity = 0; audio.boss = false;
    } else {
      if (state === 'playing') {
        simDt = game.update(rdt, view);
        const heat = game.wave + (game.mode.heat || 0);
        audio.intensity = game.boss ? 3 : heat < 3 ? 1 : heat < 6 ? 2 : 3;
        audio.boss = !!game.boss;
        if ((game.frame & 15) === 0) checkMedals();
        if (game.over) gameOver();
      } else if (state === 'paused') {
        simDt = 0;
        if (input.pauseAlt) resume(); else menu.handle(input);
      } else {
        simDt = game.update(rdt, view);
        audio.intensity = 0; audio.boss = false;
        menu.handle(input);
      }
      const target = PALETTE[(game.wave - 1) % PALETTE.length];
      for (let i = 0; i < 3; i++) wall[i] += (target[i] - wall[i]) * Math.min(1, rdt * 2);
      game.draw(L, S, renderer.top);
      drawArena(L, game.t, wall);
      renderer.flash = game.flash * (store.flash ? 1 : 0.25);
      cx = game.cam.x + game.shakeX; cy = game.cam.y + game.shakeY;
    }

    renderer.wallCol = state === 'title' ? PALETTE[0] : wall;
    fluid.step(simDt);
    cam.rx = cx; cam.ry = cy;
    renderer.render({ x: cx, y: cy }, v, time);
  }

  resize();
  titleScreen();
  requestAnimationFrame(frame);

  if (DEV) {
    window.cw = {
      game, fluid, renderer, input, audio, menu, store,
      get state() { return state; },
      startGame, pause, resume, checkMedals,
      // run n frames by hand, for when the page is hidden and rAF is throttled
      step(n = 1) {
        for (let i = 0; i < n; i++) { window.bot?.think?.(); tick(last + 1000 / 60); }
      },
    };
  }
}
