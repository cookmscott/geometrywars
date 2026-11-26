// Keyboard, mouse and controller folded into one set of actions.
// Held state: move, aim, firing. Everything else is true for one frame on press.

const DEAD = 0.15;

function stick(x, y, out) {
  const m = Math.hypot(x, y);
  if (m < DEAD) { out.x = 0; out.y = 0; return 0; }
  const s = Math.min(1, (m - DEAD) / (1 - DEAD));
  out.x = x / m * s; out.y = y / m * s;
  return s;
}

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.pressed = new Set();
    this.mouse = { x: window.innerWidth / 2, y: window.innerHeight * 0.35, down: false };
    this.rmb = false;
    this.locked = false;
    this.lockLost = false;
    this.device = 'kbm';
    this.autoFire = true;
    this.onGesture = null;
    // Patch's test presses only keys and mouse: leave pads alone there.
    this.padsOn = !new URLSearchParams(location.search).has('patch-test');

    this.move = { x: 0, y: 0 };
    this.padAim = { x: 1, y: 0 };
    this.padFiring = false;
    this.padMove = { x: 0, y: 0 };
    this.padPrev = [];
    this.navPrev = { x: 0, y: 0 };
    this.pad = null;
    this.clear();

    const gesture = () => { if (this.onGesture) this.onGesture(); };

    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(Arrow|Space|Tab|Backspace)/.test(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
      this.device = 'kbm';
      gesture();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.down = false; });

    window.addEventListener('mousemove', (e) => {
      if (this.locked) {
        this.mouse.x = Math.max(0, Math.min(window.innerWidth, this.mouse.x + e.movementX));
        this.mouse.y = Math.max(0, Math.min(window.innerHeight, this.mouse.y + e.movementY));
      } else {
        this.mouse.x = e.clientX; this.mouse.y = e.clientY;
      }
    });
    window.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.mouse.down = true;
      if (e.button === 2) this.rmb = true;
      this.device = 'kbm';
      gesture();
    });
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.down = false; });
    window.addEventListener('contextmenu', (e) => e.preventDefault());

    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === canvas;
      if (was && !this.locked) this.lockLost = true;
    });
    document.addEventListener('pointerlockerror', () => {});
  }

  clear() {
    this.dash = this.bomb = this.pause = this.pauseAlt = false;
    this.up = this.down = this.left = this.right = this.confirm = this.back = false;
  }

  requestLock() {
    if (this.device !== 'kbm' || document.pointerLockElement === this.canvas) return;
    try {
      const r = this.canvas.requestPointerLock();
      if (r && r.catch) r.catch(() => {});
    } catch { /* the cursor just stays free */ }
  }

  releaseLock() {
    if (document.pointerLockElement) document.exitPointerLock();
    this.locked = false;
    this.lockLost = false;
  }

  rumble(ms, strong, weak) {
    if (this.device !== 'pad' || !this.pad) return;
    try {
      const p = this.pad.vibrationActuator?.playEffect('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak });
      if (p && p.catch) p.catch(() => {});
    } catch { /* no rumble on this pad */ }
  }

  // Call once a frame, before anything reads actions.
  update() {
    const P = this.pressed, K = this.keys;
    this.dash = P.has('Space') || P.has('ShiftLeft') || P.has('ShiftRight');
    this.bomb = P.has('KeyE') || P.has('KeyQ') || this.rmb;
    this.pauseAlt = P.has('KeyP');
    this.pause = P.has('Escape') || this.pauseAlt;
    this.up = P.has('ArrowUp') || P.has('KeyW');
    this.down = P.has('ArrowDown') || P.has('KeyS');
    this.left = P.has('ArrowLeft') || P.has('KeyA');
    this.right = P.has('ArrowRight') || P.has('KeyD');
    this.confirm = P.has('Enter') || P.has('NumpadEnter') || P.has('Space');
    this.back = P.has('Escape') || P.has('Backspace');
    P.clear();
    this.rmb = false;

    let mx = (K.has('KeyD') || K.has('ArrowRight') ? 1 : 0) - (K.has('KeyA') || K.has('ArrowLeft') ? 1 : 0);
    let my = (K.has('KeyW') || K.has('ArrowUp') ? 1 : 0) - (K.has('KeyS') || K.has('ArrowDown') ? 1 : 0);
    if (mx && my) { mx *= Math.SQRT1_2; my *= Math.SQRT1_2; }

    this.padFiring = false;
    this.pad = null;
    if (this.padsOn && navigator.getGamepads) {
      for (const g of navigator.getGamepads()) {
        if (g && g.connected && g.mapping === 'standard') { this.pad = g; break; }
      }
    }
    const pad = this.pad;
    if (pad) {
      const held = (i) => !!pad.buttons[i] && (pad.buttons[i].pressed || pad.buttons[i].value > 0.5);
      const now = [];
      let anyPress = false;
      for (let i = 0; i < 16; i++) {
        now[i] = held(i);
        if (now[i] && !this.padPrev[i]) anyPress = true;
      }
      const hit = (i) => now[i] && !this.padPrev[i];

      const lm = stick(pad.axes[0] || 0, -(pad.axes[1] || 0), this.padMove);
      if (lm === 0) {
        this.padMove.x = (now[15] ? 1 : 0) - (now[14] ? 1 : 0);
        this.padMove.y = (now[12] ? 1 : 0) - (now[13] ? 1 : 0);
        if (this.padMove.x && this.padMove.y) { this.padMove.x *= Math.SQRT1_2; this.padMove.y *= Math.SQRT1_2; }
      }
      const rx = pad.axes[2] || 0, ry = -(pad.axes[3] || 0), rm = Math.hypot(rx, ry);
      if (rm > 0.3) { this.padAim.x = rx / rm; this.padAim.y = ry / rm; this.padFiring = true; }

      if (anyPress || lm > 0.5 || rm > 0.5) {
        if (this.device !== 'pad') this.releaseLock();
        this.device = 'pad';
        if (anyPress && this.onGesture) this.onGesture();
      }

      if (this.device === 'pad') {
        this.dash = this.dash || hit(0) || hit(4) || hit(6);
        this.bomb = this.bomb || hit(5) || hit(7) || hit(2);
        if (hit(9)) { this.pause = true; this.pauseAlt = true; }
        this.confirm = this.confirm || hit(0);
        this.back = this.back || hit(1);
        // menu steps from the d-pad, or the stick crossing a threshold
        const nx = (now[15] || pad.axes[0] > 0.6 ? 1 : 0) - (now[14] || pad.axes[0] < -0.6 ? 1 : 0);
        const ny = (now[12] || pad.axes[1] < -0.6 ? 1 : 0) - (now[13] || pad.axes[1] > 0.6 ? 1 : 0);
        if (nx !== this.navPrev.x) { if (nx > 0) this.right = true; if (nx < 0) this.left = true; }
        if (ny !== this.navPrev.y) { if (ny > 0) this.up = true; if (ny < 0) this.down = true; }
        this.navPrev.x = nx; this.navPrev.y = ny;
      }
      this.padPrev = now;
    }

    if (this.device === 'pad' && pad) { this.move.x = this.padMove.x; this.move.y = this.padMove.y; }
    else { this.move.x = mx; this.move.y = my; }
  }
}
