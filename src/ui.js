// One menu at a time, driven by mouse, keyboard or controller alike.
// A screen is { logo?, title?, sub?, stats?, items, foot?, back?, dim? } where an
// item is { label, action } or { label, value(), change(dir) }.

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class Menu {
  constructor(root, audio) {
    this.root = root;
    this.audio = audio;
    this.def = null;
    this.sel = 0;
    this.rows = [];
  }

  get open() { return !!this.def; }

  show(def, sel = 0) {
    this.def = def;
    this.sel = sel;
    this.root.innerHTML = '';
    this.root.className = def.dim ? 'dim' : def.soft ? 'soft' : '';
    const panel = el('div', 'panel' + (def.logo ? ' title' : '') + (def.wide ? ' wide' : ''));
    if (def.logo) {
      panel.append(el('div', 'logo', def.logo));
      if (def.sub) panel.append(el('div', 'tagline', def.sub));
    } else {
      if (def.title) panel.append(el('h2', '', def.title));
      if (def.sub) panel.append(el('div', 'sub', def.sub));
    }
    if (def.stats) {
      const s = el('div', 'stats');
      for (const [k, v, hot] of def.stats) {
        const row = el('div', 'stat' + (hot ? ' hot' : ''));
        row.append(el('span', '', k), el('b', '', v));
        s.append(row);
      }
      panel.append(s);
    }
    if (def.lines) {
      const c = el('div', 'lines');
      for (const [k, v] of def.lines) {
        const row = el('div', 'line');
        row.append(el('span', '', k), el('b', '', v));
        c.append(row);
      }
      panel.append(c);
    }
    // anything a screen wants to lay out for itself
    if (def.body) panel.append(def.body);
    const list = el('ul', 'items');
    this.rows = def.items.map((it, i) => {
      const li = el('li', 'item' + (it.change ? ' has-val' : '') + (it.desc ? ' card' : ''));
      li.append(el('span', 'lbl', it.label));
      if (it.tag) li.append(el('span', 'tag', it.tag));
      if (it.desc) li.append(el('span', 'desc', it.desc));
      let val = null;
      if (it.change) {
        const box = el('span', 'val');
        const l = el('span', 'arrow', '◂'), r = el('span', 'arrow', '▸');
        val = el('span', 'v', it.value());
        l.addEventListener('click', (e) => { e.stopPropagation(); this._change(i, -1); });
        r.addEventListener('click', (e) => { e.stopPropagation(); this._change(i, 1); });
        box.append(l, val, r);
        li.append(box);
      }
      // only a moving mouse takes the highlight: a menu opening under a parked cursor must not
      li.addEventListener('mousemove', () => this._select(i, false));
      li.addEventListener('click', () => { this._select(i, false); if (it.change) this._change(i, 1); else this._act(i); });
      list.append(li);
      return { li, val };
    });
    panel.append(list);
    if (def.foot) panel.append(el('div', 'foot', def.foot));
    this.root.append(panel);
    this.root.classList.remove('hidden');
    this._mark();
  }

  hide() {
    this.def = null;
    this.rows = [];
    this.root.classList.add('hidden');
    this.root.innerHTML = '';
  }

  _mark() {
    this.rows.forEach((r, i) => r.li.classList.toggle('sel', i === this.sel));
  }

  _select(i, sound = true) {
    if (i === this.sel) return;
    this.sel = i;
    this._mark();
    if (sound) this.audio.ui('move');
  }

  _change(i, dir) {
    const it = this.def.items[i];
    it.change(dir);
    // a change may have swapped in a whole new screen; then there is nothing here to refresh
    if (!this.def || this.def.items[i] !== it) { this.audio.ui('move'); return; }
    if (this.rows[i] && this.rows[i].val) this.rows[i].val.textContent = it.value();
    this.audio.ui('move');
  }

  _act(i) {
    this.audio.ui('select');
    this.def.items[i].action();
  }

  handle(inp) {
    const def = this.def;
    if (!def) return;
    const n = def.items.length;
    if (inp.up) this._select((this.sel + n - 1) % n);
    if (inp.down) this._select((this.sel + 1) % n);
    const it = def.items[this.sel];
    if (it.change) {
      if (inp.left) this._change(this.sel, -1);
      if (inp.right || inp.confirm) this._change(this.sel, 1);
    } else if (inp.confirm) {
      this._act(this.sel);
      return;
    }
    if (inp.back && def.back) { this.audio.ui('move'); def.back(); }
  }
}
