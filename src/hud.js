// The in-game overlay. Only touches the DOM when a value actually changes.
import { POWERS, TIMED } from './game.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.root = $('hud');
    this.el = {
      score: $('score'), best: $('best'), mult: $('mult'), wave: $('wave'),
      lives: $('lives'), bombs: $('bombs'), dash: $('dash'), powers: $('powers'),
      banner: $('banner'), toast: $('toast'), boss: $('boss'), bossName: $('boss-name'), bossBar: $('boss-bar'),
      medal: $('medal'), medalName: $('medal-name'), hint: $('hint'),
    };
    this.cache = {};
  }

  show(on) {
    this.root.classList.toggle('hidden', !on);
    if (!on) { this.el.medal.classList.remove('run'); this.el.hint.classList.remove('run'); }
  }

  _set(key, value, fn) {
    if (this.cache[key] === value) return;
    this.cache[key] = value;
    fn(value);
  }

  update(g) {
    const el = this.el, p = g.player;
    this._set('score', g.score, (v) => { el.score.textContent = v.toLocaleString('en-US'); });
    this._set('best', Math.max(g.best, g.score), (v) => { el.best.textContent = v.toLocaleString('en-US'); });
    this._set('mult', g.mult, (v) => {
      el.mult.textContent = '×' + v;
      el.mult.classList.remove('pop');
      void el.mult.offsetWidth;
      el.mult.classList.add('pop');
    });
    if (g.mode.time) {
      // Rush counts down instead of naming the wave
      const s = Math.ceil(g.timeLeft);
      this._set('wave', 't' + s, () => {
        el.wave.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
        el.wave.classList.add('clock');
        el.wave.classList.toggle('low', s <= 10);
      });
    } else {
      this._set('wave', g.wave, (v) => { el.wave.textContent = 'WAVE ' + v; el.wave.classList.remove('clock', 'low'); });
    }
    this._set('lives', g.mode.endless ? -1 : Math.max(0, g.lives), (v) => {
      el.lives.innerHTML = v < 0 ? '<b class="inf">∞</b>' : '<i class="pip ship"></i>'.repeat(v);
    });
    const b = g.boss;
    this._set('boss', b ? b.name : '', (v) => { el.boss.classList.toggle('hidden', !v); el.bossName.textContent = v; });
    if (b) this._set('bossHp', Math.ceil(g.bossHp() / b.max * 200), (v) => { el.bossBar.style.width = (v / 2) + '%'; });
    this._set('bombs', g.bombs, (v) => { el.bombs.innerHTML = '<i class="pip nova"></i>'.repeat(v); });
    const dash = Math.round(Math.max(0, Math.min(1, 1 - p.dashCd / 0.95)) * 20);
    this._set('dash', dash, (v) => {
      el.dash.style.width = (v * 5) + '%';
      el.dash.classList.toggle('ready', v >= 20);
    });
    let key = p.shield ? 'S' : '';
    for (const k of TIMED) if (p[k] > 0) key += k + Math.ceil(p[k]);
    this._set('powers', key, () => {
      let html = '';
      for (const k of TIMED) {
        if (p[k] > 0) html += `<span class="power" style="--c:${css(POWERS[k].c)}">${POWERS[k].label} <b>${Math.ceil(p[k])}</b></span>`;
      }
      if (p.shield) html += `<span class="power" style="--c:${css(POWERS.shield.c)}">SHIELD</span>`;
      el.powers.innerHTML = html;
    });
  }

  banner(text) { restart(this.el.banner, text); }
  toast(text) { restart(this.el.toast, text); }
  medal(name) { this.el.medalName.textContent = name; restart(this.el.medal); }
  hint(text) { restart(this.el.hint, text); }
}

function css(c) {
  return `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;
}

function restart(el, text) {
  if (text !== undefined) el.textContent = text;
  el.classList.remove('run');
  void el.offsetWidth;
  el.classList.add('run');
}
