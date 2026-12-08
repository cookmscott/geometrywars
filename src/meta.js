// What sits around a run: the modes, the medals, and the records kept between
// sessions. Nothing here touches the simulation.

export const MODES = {
  surge: {
    id: 'surge', name: 'SURGE', lives: 2, bombs: 3, guns: true, bosses: true,
    blurb: 'Endless waves, and a guardian at every fifth.',
    hint: 'A guardian arrives every fifth wave',
  },
  rush: {
    id: 'rush', name: 'RUSH', lives: 0, bombs: 3, guns: true, endless: true, time: 180, waveLen: 15, heat: 2,
    blurb: 'Three minutes, endless ships. Score all you can.',
    hint: 'Ships are endless. The clock is not.',
  },
  slip: {
    id: 'slip', name: 'SLIPSTREAM', lives: 2, bombs: 2, guns: false, wake: true,
    types: ['drifter', 'seeker', 'weaver', 'skimmer', 'splitter', 'shard', 'lancer'],
    powers: ['swarm', 'shield', 'nova'],
    blurb: 'No guns. Your wake burns. Draw lines through them.',
    hint: 'No guns: lead them across your burning wake',
  },
};
export const MODE_ORDER = ['surge', 'rush', 'slip'];

// Each test reads the live game, so a medal lands the moment it is earned.
export const MEDALS = [
  { id: 'k250', name: 'SWEEPER', desc: 'Destroy 250 in one run', test: (g) => g.kills >= 250 },
  { id: 'k1000', name: 'SCOURGE', desc: 'Destroy 1,000 in one run', test: (g) => g.kills >= 1000 },
  { id: 'm100', name: 'SATURATED', desc: 'Reach a ×100 multiplier', test: (g) => g.maxMult >= 100 },
  { id: 'm500', name: 'SUPERSATURATED', desc: 'Reach a ×500 multiplier', test: (g) => g.maxMult >= 500 },
  { id: 'w10', name: 'DEEP WATER', desc: 'Reach wave 10 in Surge', test: (g) => g.mode.id === 'surge' && g.wave >= 10 },
  { id: 'w20', name: 'ABYSSAL', desc: 'Reach wave 20 in Surge', test: (g) => g.mode.id === 'surge' && g.wave >= 20 },
  { id: 'prism', name: 'PRISM BREAKER', desc: 'Defeat the Prism', test: (g) => g.run.guardians.includes('prism') },
  { id: 'undertow', name: 'AGAINST THE PULL', desc: 'Defeat the Undertow', test: (g) => g.run.guardians.includes('undertow') },
  { id: 'binary', name: 'UNBOUND', desc: 'Defeat the Binary', test: (g) => g.run.guardians.includes('binary') },
  { id: 'clean', name: 'UNTOUCHED', desc: 'Defeat a guardian without losing a ship to it', test: (g) => g.run.clean },
  { id: 'dry', name: 'DRY POWDER', desc: 'Reach wave 6 in Surge without a nova', test: (g) => g.mode.id === 'surge' && g.wave >= 6 && g.run.novas === 0 },
  { id: 'rush', name: 'FLASH FLOOD', desc: 'Score 5,000,000 in Rush', test: (g) => g.mode.id === 'rush' && g.score >= 5e6 },
  { id: 'rushclean', name: 'DRY RUN', desc: 'Finish a Rush without losing a ship', test: (g) => g.mode.id === 'rush' && g.over && g.endReason === 'time' && g.run.deaths === 0 },
  { id: 'slip', name: 'LINEWORK', desc: 'Destroy 150 in one Slipstream run', test: (g) => g.mode.id === 'slip' && g.kills >= 150 },
];

// ?dev runs (bots, test harnesses) keep their own records, so they never touch a player's
const KEY = new URLSearchParams(location.search).has('dev') ? 'chromawake.dev' : 'chromawake.v1';
const DEFAULTS = {
  music: 7, sfx: 8, quality: 'high', autoFire: true, shake: 2, flash: true,
  mode: 'surge', records: {}, medals: {}, runs: {},
  life: { runs: 0, kills: 0, time: 0, guardians: 0, mult: 1 },
};

export function loadStore() {
  let raw = {};
  try { raw = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* start fresh */ }
  const s = Object.assign({}, DEFAULTS, raw);
  s.records = Object.assign({}, raw.records);
  s.medals = Object.assign({}, raw.medals);
  s.runs = Object.assign({}, raw.runs);
  s.life = Object.assign({}, DEFAULTS.life, raw.life);
  // scores saved before modes existed were all Surge runs
  if (!s.records.surge && Array.isArray(raw.scores) && raw.scores.length) {
    s.records.surge = raw.scores.map((score) => ({ score }));
  }
  delete s.scores; delete s.best;
  if (!MODES[s.mode]) s.mode = 'surge';
  return s;
}

export function saveStore(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: play on without saving */ }
}

export const bestOf = (s, mode) => (s.records[mode] && s.records[mode][0] ? s.records[mode][0].score : 0);

// Files a finished run. Returns its place on the mode's table (1 is the top),
// or 0 if it did not make the five.
export function fileRun(s, g) {
  const id = g.mode.id;
  s.runs[id] = (s.runs[id] || 0) + 1;
  const L = s.life;
  L.runs++; L.kills += g.kills; L.time += g.time; L.guardians += g.run.guardians.length;
  L.mult = Math.max(L.mult, g.maxMult);
  if (g.score <= 0) return 0;
  const row = { score: g.score, wave: g.wave, kills: g.kills, mult: g.maxMult, at: Date.now() };
  const list = [...(s.records[id] || []), row].sort((a, b) => b.score - a.score).slice(0, 5);
  s.records[id] = list;
  return list.indexOf(row) + 1;
}

// Medals earned by the game as it stands that the store does not hold yet.
export function newMedals(s, g) {
  const out = [];
  for (const m of MEDALS) {
    if (s.medals[m.id] || !m.test(g)) continue;
    s.medals[m.id] = Date.now();
    out.push(m);
  }
  return out;
}
