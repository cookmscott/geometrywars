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

const DEV = new URLSearchParams(location.search).has('dev');
const KEY = 'chromawake.v1';
const fmt = (n) => n.toLocaleString('en-US');

function loadStore() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
const store = Object.assign({ best: 0, scores: [], music: 7, sfx: 8, quality: 'high', autoFire: true }, loadStore());
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* private mode: play on without saving */ }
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
  const game = new Game({ fluid, audio, input, hud, best: store.best });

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
        { label: 'PLAY', action: startGame },
        { label: 'SETTINGS', action: () => settingsScreen(() => titleScreen(1)) },
        { label: 'HOW TO PLAY', action: () => helpScreen(() => titleScreen(2)) },
      ],
      foot: (store.best ? 'BEST  ' + fmt(store.best) + '\n' : '') + hint(),
    }, sel);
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
      sub: 'Everything here floats in the same fluid. Your shots, your dash and every blast push it around, and the currents carry enemies and droplets with them.',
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
      foot: 'Anything cyan-white is yours to grab: droplets raise your multiplier. Dash is brief invulnerability. A nova clears the screen around you.',
    });
  }

  function pauseScreen(sel = 0) {
    reopen = pauseScreen;
    menu.show({
      title: 'PAUSED', dim: true, back: resume,
      items: [
        { label: 'RESUME', action: resume },
        { label: 'RESTART', action: startGame },
        { label: 'SETTINGS', action: () => settingsScreen(() => pauseScreen(2)) },
        { label: 'HOW TO PLAY', action: () => helpScreen(() => pauseScreen(3)) },
        { label: 'QUIT TO TITLE', action: () => titleScreen(0) },
      ],
      foot: hint(),
    }, sel);
  }

  function startGame() {
    game.reset();
    game.best = store.best;
    hud.cache = {};
    menu.hide();
    setState('playing');
    hud.banner('WAVE 1');
    audio.unlock();
    input.requestLock();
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
    const newBest = game.score > store.best;
    if (newBest) store.best = game.score;
    if (game.score > 0) store.scores = [...store.scores, game.score].sort((a, b) => b - a).slice(0, 5);
    save();
    input.releaseLock();
    setState('gameover');
    gameOverScreen(newBest);
  }

  function gameOverScreen(newBest, sel = 0) {
    reopen = (i) => gameOverScreen(newBest, i);
    menu.show({
      title: 'GAME OVER', dim: true,
      sub: newBest ? 'New best score' : '',
      stats: [
        ['SCORE', fmt(game.score), newBest],
        ['BEST', fmt(store.best)],
        ['WAVE', String(game.wave)],
        ['DESTROYED', fmt(game.kills)],
        ['TOP MULTIPLIER', '×' + game.maxMult],
      ],
      items: [
        { label: 'PLAY AGAIN', action: startGame },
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
      audio.intensity = 0;
    } else {
      if (state === 'playing') {
        simDt = game.update(rdt, view);
        audio.intensity = game.wave < 3 ? 1 : game.wave < 6 ? 2 : 3;
        if (game.over) gameOver();
      } else if (state === 'paused') {
        simDt = 0;
        if (input.pauseAlt) resume(); else menu.handle(input);
      } else {
        simDt = game.update(rdt, view);
        audio.intensity = 0;
        menu.handle(input);
      }
      const target = PALETTE[(game.wave - 1) % PALETTE.length];
      for (let i = 0; i < 3; i++) wall[i] += (target[i] - wall[i]) * Math.min(1, rdt * 2);
      game.draw(L, S);
      drawArena(L, game.t, wall);
      renderer.flash = game.flash;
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
      startGame, pause, resume,
      // run n frames by hand, for when the page is hidden and rAF is throttled
      step(n = 1) {
        for (let i = 0; i < n; i++) { window.bot?.think?.(); tick(last + 1000 / 60); }
      },
    };
  }
}
