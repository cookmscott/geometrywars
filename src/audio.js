// All sound is synthesised: effects from oscillators and filtered noise, and
// a small step-sequenced score whose layers come in as the game heats up.

const BPM = 118;
const STEP = 60 / BPM / 4;
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

// D minor: i - VI - III - VII
const CHORDS = [
  { root: 38, tones: [62, 65, 69] },   // Dm
  { root: 34, tones: [58, 62, 65] },   // Bb
  { root: 41, tones: [60, 65, 69] },   // F
  { root: 36, tones: [60, 64, 67] },   // C
];
const PROG = [0, 0, 1, 1, 2, 2, 3, 3];
// while a guardian is up the harmony tightens to a two-chord grind: Dm - Eb
const BOSS_CHORDS = [
  { root: 38, tones: [62, 65, 69] },   // Dm
  { root: 39, tones: [58, 63, 67] },   // Eb
];
const BOSS_PROG = [0, 0, 1, 0, 0, 0, 1, 1];
const BASS = [1, 0, 0, 1, 0, 0, 2, 0, 1, 0, 0, 1, 0, 0, 2, 0];
const ARP = [
  [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0],
  [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0],
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0],
  [1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1],
];
const PENTA = [0, 3, 5, 7, 10];

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.music = 0.6;
    this.sfx = 0.8;
    this.intensity = 0;
    this.boss = false;
    this.step = 0;
    this.next = 0;
    this.last = {};
  }

  unlock() {
    if (!this.ctx) {
      try { this._init(); } catch { this.ctx = null; return; }
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }

  _init() {
    const C = window.AudioContext || window.webkitAudioContext;
    const ctx = new C();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 6; comp.attack.value = 0.003; comp.release.value = 0.2;
    this.master.connect(comp);
    comp.connect(ctx.destination);

    this.sfxBus = ctx.createGain();
    this.sfxBus.connect(this.master);

    this.musicBus = ctx.createGain();
    this.musicFilter = ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 18000;
    this.musicBus.connect(this.musicFilter);
    this.musicFilter.connect(this.master);

    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = STEP * 3;
    const fb = ctx.createGain();
    fb.gain.value = 0.38;
    this.delay.connect(fb); fb.connect(this.delay);
    this.delay.connect(this.musicBus);

    const len = Math.floor(ctx.sampleRate * 1.5);
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    this.setVolumes(this.music, this.sfx);
    this.next = ctx.currentTime + 0.1;
  }

  setVolumes(music, sfx) {
    this.music = music; this.sfx = sfx;
    if (!this.ctx) return;
    this.musicBus.gain.value = music * 0.55;
    this.sfxBus.gain.value = sfx * 0.9;
  }

  setMuffled(on) {
    if (!this.ctx) return;
    this.musicFilter.frequency.setTargetAtTime(on ? 480 : 18000, this.ctx.currentTime, 0.12);
  }

  // ---- voices -------------------------------------------------------------
  _tone(type, f0, f1, dur, gain, at = 0, bus = this.sfxBus, attack = 0.004) {
    const ctx = this.ctx, t = (at || ctx.currentTime);
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(bus);
    o.start(t); o.stop(t + dur + 0.03);
    return g;
  }

  _noise(dur, gain, f0, f1, type = 'lowpass', q = 0.8, at = 0, bus = this.sfxBus) {
    const ctx = this.ctx, t = (at || ctx.currentTime);
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(bus);
    s.start(t, Math.random() * (1.5 - Math.min(dur, 1.2) - 0.05), dur + 0.05);
  }

  _ok(name, gap) {
    if (!this.ctx || this.ctx.state !== 'running') return false;
    const t = this.ctx.currentTime;
    if (t - (this.last[name] ?? -9) < gap) return false;
    this.last[name] = t;
    return true;
  }

  // ---- effects ------------------------------------------------------------
  shoot() {
    if (!this._ok('shoot', 0.045)) return;
    this._tone('square', 720 + Math.random() * 70, 230, 0.07, 0.03);
    this._noise(0.035, 0.03, 6000, 3000, 'highpass');
  }

  hit() {
    if (!this._ok('hit', 0.03)) return;
    this._tone('triangle', 540, 300, 0.05, 0.07);
  }

  explode(size) {
    if (!this._ok('explode', 0.035)) return;
    this._noise(0.2 + size * 0.4, 0.2 + size * 0.28, 2600 - size * 1200, 110, 'lowpass');
    this._tone('sine', 175 - size * 70, 36, 0.18 + size * 0.34, 0.28 + size * 0.3);
  }

  missile() {
    if (!this._ok('missile', 0.08)) return;
    this._noise(0.22, 0.09, 900, 5200, 'bandpass', 2);
    this._tone('sawtooth', 190, 420, 0.16, 0.035);
  }

  zap() {
    if (!this._ok('zap', 0.05)) return;
    this._tone('sawtooth', 1900 + Math.random() * 500, 320, 0.07, 0.035);
    this._noise(0.05, 0.05, 7000, 2500, 'highpass');
  }

  pickup(streak) {
    if (!this._ok('pickup', 0.025)) return;
    const s = Math.min(streak, 14);
    const f = midi(74 + PENTA[s % 5] + 12 * Math.floor(s / 5));
    this._tone('sine', f, f, 0.13, 0.085);
    this._tone('triangle', f * 2, f * 2, 0.07, 0.025);
  }

  dash() {
    if (!this._ok('dash', 0.1)) return;
    this._noise(0.26, 0.26, 500, 4600, 'bandpass', 1.4);
  }

  nova() {
    if (!this._ok('nova', 0.2)) return;
    this._tone('sine', 115, 27, 1.2, 0.75);
    this._tone('sawtooth', 240, 38, 0.5, 0.13);
    this._noise(1.2, 0.5, 5200, 70, 'lowpass');
  }

  death() {
    if (!this._ok('death', 0.2)) return;
    this._tone('sawtooth', 430, 38, 1.0, 0.28);
    this._noise(1.0, 0.45, 3200, 90, 'lowpass');
  }

  powerup() {
    if (!this._ok('powerup', 0.1)) return;
    const t = this.ctx.currentTime;
    [0, 4, 7, 12].forEach((n, i) => this._tone('square', midi(74 + n), midi(74 + n), 0.11, 0.05, t + i * 0.06));
  }

  heavy() {
    if (!this._ok('heavy', 0.5)) return;
    this._tone('sawtooth', 73, 52, 0.7, 0.12);
    this._tone('sine', 55, 44, 0.8, 0.2);
  }

  charge() {
    if (!this._ok('charge', 0.12)) return;
    this._tone('sawtooth', 170, 880, 0.7, 0.05, 0, this.sfxBus, 0.3);
  }

  pulse() {
    if (!this._ok('pulse', 0.08)) return;
    this._tone('sine', 310, 58, 0.42, 0.3);
    this._noise(0.3, 0.14, 1600, 200, 'lowpass');
  }

  wave() {
    if (!this._ok('wave', 0.5)) return;
    const t = this.ctx.currentTime;
    [62, 69, 74].forEach((n, i) => this._tone('triangle', midi(n), midi(n), 0.9, 0.07, t + i * 0.05, this.sfxBus, 0.05));
  }

  // a guardian is coming: three falling two-tone blasts
  alarm() {
    if (!this._ok('alarm', 1)) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      this._tone('sawtooth', 466, 440, 0.2, 0.09, t + i * 0.42, this.sfxBus, 0.02);
      this._tone('sawtooth', 311, 294, 0.2, 0.09, t + i * 0.42 + 0.2, this.sfxBus, 0.02);
    }
    this._tone('sine', 62, 40, 1.4, 0.3, t);
  }

  bossDown() {
    if (!this._ok('bossDown', 1)) return;
    const t = this.ctx.currentTime;
    this._tone('sine', 130, 24, 1.8, 0.8);
    this._noise(1.8, 0.55, 6000, 60, 'lowpass');
    [62, 66, 69, 74, 78, 81].forEach((n, i) => this._tone('triangle', midi(n), midi(n), 1.4, 0.07, t + 0.25 + i * 0.07, this.sfxBus, 0.03));
  }

  medal() {
    if (!this._ok('medal', 0.3)) return;
    const t = this.ctx.currentTime;
    [81, 86, 93].forEach((n, i) => this._tone('sine', midi(n), midi(n), 0.5, 0.07, t + i * 0.09, this.sfxBus, 0.01));
  }

  ui(kind) {
    if (!this._ok('ui', 0.02)) return;
    if (kind === 'move') this._tone('square', 620, 620, 0.035, 0.03);
    else this._tone('square', 780, 1240, 0.09, 0.045);
  }

  // ---- score --------------------------------------------------------------
  tick() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (this.next < ctx.currentTime - 0.25) this.next = ctx.currentTime + 0.05;
    while (this.next < ctx.currentTime + 0.14) {
      this._step(this.step, this.next);
      this.step = (this.step + 1) % 128;
      this.next += STEP;
    }
  }

  _step(s, t) {
    const I = this.intensity, bus = this.musicBus;
    const bar = (s >> 4) % 8;
    const st = s & 15, ch = this.boss ? BOSS_CHORDS[BOSS_PROG[bar]] : CHORDS[PROG[bar]];

    if (st === 0) {
      // pad: two detuned saws per chord tone through a low filter
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 520 + I * 260; f.Q.value = 0.6;
      f.connect(bus);
      for (const n of ch.tones) {
        for (const det of [-7, 8]) {
          const o = this.ctx.createOscillator();
          o.type = 'sawtooth';
          o.frequency.value = midi(n - 12);
          o.detune.value = det;
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.028, t + STEP * 4);
          g.gain.setValueAtTime(0.028, t + STEP * 12);
          g.gain.linearRampToValueAtTime(0.0001, t + STEP * 17);
          o.connect(g); g.connect(f);
          o.start(t); o.stop(t + STEP * 17.2);
        }
      }
    }
    if (I >= 1 && st % 4 === 0) {
      this._tone('sine', 150, 42, 0.2, 0.5, t, bus, 0.002);
    }
    if (I >= 2 && st % 4 === 2) this._noise(0.04, 0.07, 9000, 9000, 'highpass', 0.8, t, bus);
    if (I >= 3 && st % 2 === 1) this._noise(0.025, 0.035, 10000, 10000, 'highpass', 0.8, t, bus);
    if (I >= 3 && (st === 4 || st === 12)) {
      this._noise(0.14, 0.16, 1900, 1900, 'bandpass', 0.9, t, bus);
      this._tone('triangle', 210, 150, 0.09, 0.12, t, bus);
    }
    if (I >= 1 && BASS[st]) {
      const n = ch.root + (BASS[st] === 2 ? 12 : 0);
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass'; f.Q.value = 4;
      f.frequency.setValueAtTime(900 + I * 300, t);
      f.frequency.exponentialRampToValueAtTime(140, t + STEP * 1.8);
      f.connect(bus);
      this._tone('sawtooth', midi(n), midi(n), STEP * 1.9, 0.2, t, f);
    }
    if (ARP[I][st]) {
      const k = (s * 7 + (s >> 2)) % 6;
      const n = ch.tones[k % 3] + (k >= 3 ? 12 : 0) + (I >= 2 ? 12 : 0);
      const g = this._tone(I >= 2 ? 'square' : 'triangle', midi(n), midi(n), STEP * 1.6, I >= 2 ? 0.035 : 0.05, t, bus);
      g.connect(this.delay);
    }
  }
}
