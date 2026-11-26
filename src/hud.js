// The in-game overlay. Only touches the DOM when a value actually changes.
import { POWERS } from './game.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.root = $('hud');
    this.el = {
      score: $('score'), best: $('best'), mult: $('mult'), wave: $('wave'),
      lives: $('lives'), bombs: $('bombs'), dash: $('dash'), powers: $('powers'),
      banner: $('banner'), toast: $('toast'),
    };
    this.cache = {};
  }

  show(on) { this.root.classList.toggle('hidden', !on); }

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
    this._set('wave', g.wave, (v) => { el.wave.textContent = 'WAVE ' + v; });
    this._set('lives', Math.max(0, g.lives), (v) => { el.lives.innerHTML = '<i class="pip ship"></i>'.repeat(v); });
    this._set('bombs', g.bombs, (v) => { el.bombs.innerHTML = '<i class="pip nova"></i>'.repeat(v); });
    const dash = Math.round(Math.max(0, Math.min(1, 1 - p.dashCd / 0.95)) * 20);
    this._set('dash', dash, (v) => {
      el.dash.style.width = (v * 5) + '%';
      el.dash.classList.toggle('ready', v >= 20);
    });
    let key = p.shield ? 'S' : '';
    for (const k of ['spread', 'rapid', 'pierce']) if (p[k] > 0) key += k + Math.ceil(p[k]);
    this._set('powers', key, () => {
      let html = '';
      for (const k of ['spread', 'rapid', 'pierce']) {
        if (p[k] > 0) html += `<span class="power" style="--c:${css(POWERS[k].c)}">${POWERS[k].label} <b>${Math.ceil(p[k])}</b></span>`;
      }
      if (p.shield) html += `<span class="power" style="--c:${css(POWERS.shield.c)}">SHIELD</span>`;
      el.powers.innerHTML = html;
    });
  }

  banner(text) { restart(this.el.banner, text); }
  toast(text) { restart(this.el.toast, text); }
}

function css(c) {
  return `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;
}

function restart(el, text) {
  el.textContent = text;
  el.classList.remove('run');
  void el.offsetWidth;
  el.classList.add('run');
}
