'use strict';
/* DrawingBoard: pointer-events canvas editor (brush, pencil, marker, eraser, fill, undo/redo) */
class DrawingBoard {
  constructor(wrap) {
    this.wrap = wrap;
    const r = wrap.getBoundingClientRect();
    const aspect = Math.min(1.8, Math.max(0.55, r.width / Math.max(r.height, 1)));
    const LONG = 1280;                                   // visoka interna rezolucija neovisno o ekranu
    if (aspect >= 1) { this.W = LONG; this.H = Math.round(LONG / aspect); } else { this.H = LONG; this.W = Math.round(LONG * aspect); }
    const c = this.canvas = document.createElement('canvas');
    c.width = this.W; c.height = this.H; c.className = 'board';
    wrap.appendChild(c);
    this.ctx = c.getContext('2d', { willReadFrequently: true });
    this.ctx.fillStyle = '#fff'; this.ctx.fillRect(0, 0, this.W, this.H);
    this.tool = 'brush'; this.color = '#111827'; this.size = 8;
    this.undoStack = []; this.redoStack = []; this.maxHist = 14;
    this.locked = false; this.pid = null; this.dirty = false;
    this.onHistory = null;
    this._bind();
    this.ro = new ResizeObserver(() => this.fit());
    this.ro.observe(wrap); this.fit();
  }
  fit() {
    const aw = this.wrap.clientWidth, ah = this.wrap.clientHeight;
    if (!aw || !ah) return;
    const s = Math.min(aw / this.W, ah / this.H);
    this.canvas.style.width = Math.floor(this.W * s) + 'px';
    this.canvas.style.height = Math.floor(this.H * s) + 'px';
  }
  setTool(t) { this.tool = t; }
  setColor(c) { this.color = c; if (this.tool === 'eraser') this.tool = 'brush'; }
  setSize(s) { this.size = Math.max(1, Math.min(80, +s)); }
  lock() { this.locked = true; this.pid = null; this.canvas.classList.add('locked'); }
  destroy() { this.ro.disconnect(); document.removeEventListener('keydown', this._key); this.canvas.remove(); }

  /* ----- povijest ----- */
  _snap() { return this.ctx.getImageData(0, 0, this.W, this.H); }
  _push(before) {
    this.undoStack.push(before); if (this.undoStack.length > this.maxHist) this.undoStack.shift();
    this.redoStack = []; this.dirty = true; this._hist();
  }
  undo() {
    if (this.locked || !this.undoStack.length) return;
    this.redoStack.push(this._snap()); this.ctx.putImageData(this.undoStack.pop(), 0, 0); this._hist();
  }
  redo() {
    if (this.locked || !this.redoStack.length) return;
    this.undoStack.push(this._snap()); this.ctx.putImageData(this.redoStack.pop(), 0, 0); this._hist();
  }
  clear() {
    if (this.locked) return;
    this._push(this._snap());
    this.ctx.globalAlpha = 1; this.ctx.fillStyle = '#fff'; this.ctx.fillRect(0, 0, this.W, this.H);
  }
  _hist() { if (this.onHistory) this.onHistory(this.undoStack.length, this.redoStack.length); }

  /* ----- pointer events ----- */
  _bind() {
    const c = this.canvas;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', (e) => this._down(e));
    c.addEventListener('pointermove', (e) => this._move(e));
    const up = (e) => this._up(e);
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('lostpointercapture', up);
    // zabrani scroll / zoom stranice dok se crta
    for (const ev of ['touchstart', 'touchmove']) this.wrap.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    this._key = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); this.undo(); }
      else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); this.redo(); }
    };
    document.addEventListener('keydown', this._key);
  }
  _pt(e) {
    const r = this.canvas.getBoundingClientRect();
    const pen = e.pointerType === 'pen';
    return { x: (e.clientX - r.left) * this.W / r.width, y: (e.clientY - r.top) * this.H / r.height, p: pen ? (e.pressure || 0.5) : 0.5, pen };
  }
  _width(p) {
    const f = p.pen ? 0.35 + p.p * 1.3 : 1;
    switch (this.tool) {
      case 'pencil': return Math.max(1, this.size * 0.45) * f;
      case 'marker': return this.size * 1.8;
      case 'eraser': return this.size * 1.6;
      default: return this.size * f;
    }
  }
  _style(p) {
    const x = this.ctx;
    x.lineCap = 'round'; x.lineJoin = 'round';
    x.strokeStyle = x.fillStyle = this.tool === 'eraser' ? '#ffffff' : this.color;
    x.globalAlpha = this.tool === 'pencil' ? 0.9 : (this.tool === 'marker' ? 0.5 : 1);
    x.lineWidth = this._width(p);
  }
  _down(e) {
    if (this.locked || this.pid !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const p = this._pt(e);
    if (this.tool === 'fill') {
      const before = this._snap();
      if (this._fill(Math.round(p.x), Math.round(p.y))) this._push(before);
      return;
    }
    this.pid = e.pointerId;
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    this.before = this._snap();
    this.pts = [p]; this.last = p;
    const x = this.ctx;
    if (this.tool !== 'marker') {
      this._style(p); x.beginPath(); x.arc(p.x, p.y, x.lineWidth / 2, 0, Math.PI * 2); x.fill(); x.globalAlpha = 1;
    } else this._markerRedraw();
  }
  _move(e) {
    if (this.pid !== e.pointerId || this.locked) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (evs.length ? evs : [e])) {
      const raw = this._pt(ev), a = 0.5, l = this.last;
      const sm = { x: l.x + (raw.x - l.x) * a, y: l.y + (raw.y - l.y) * a, p: l.p + (raw.p - l.p) * 0.3, pen: raw.pen };
      if (Math.hypot(sm.x - l.x, sm.y - l.y) < 0.8) continue;          // anti-jitter
      this.pts.push(sm); this.last = sm;
      this.tool === 'marker' ? this._markerRedraw() : this._segment();
    }
  }
  _up(e) {
    if (this.pid === null || (e && e.pointerId !== undefined && e.pointerId !== this.pid)) return;
    const raw = e && e.clientX !== undefined ? this._pt(e) : null;
    if (raw && this.pts.length) {                                       // dovuci liniju do stvarne zadnje tačke
      this.pts.push(raw); this.last = raw;
      this.tool === 'marker' ? this._markerRedraw() : this._segment();
    }
    this.ctx.globalAlpha = 1;
    this._push(this.before);
    this.pid = null; this.pts = []; this.before = null;
  }
  _segment() {
    const x = this.ctx, P = this.pts, n = P.length;
    this._style(P[n - 1]);
    x.beginPath();
    if (n < 3) { x.moveTo(P[0].x, P[0].y); x.lineTo(P[n - 1].x, P[n - 1].y); }
    else {
      const m0 = { x: (P[n - 3].x + P[n - 2].x) / 2, y: (P[n - 3].y + P[n - 2].y) / 2 };
      const m1 = { x: (P[n - 2].x + P[n - 1].x) / 2, y: (P[n - 2].y + P[n - 1].y) / 2 };
      x.moveTo(m0.x, m0.y); x.quadraticCurveTo(P[n - 2].x, P[n - 2].y, m1.x, m1.y);
    }
    x.stroke(); x.globalAlpha = 1;
  }
  _markerRedraw() {                                                    // marker: cijeli potez odjednom (bez tamnih preklapanja)
    const x = this.ctx, P = this.pts;
    x.putImageData(this.before, 0, 0);
    this._style(P[0]);
    x.beginPath(); x.moveTo(P[0].x, P[0].y);
    if (P.length === 1) x.lineTo(P[0].x + 0.01, P[0].y);
    for (let i = 1; i < P.length - 1; i++) x.quadraticCurveTo(P[i].x, P[i].y, (P[i].x + P[i + 1].x) / 2, (P[i].y + P[i + 1].y) / 2);
    if (P.length > 1) x.lineTo(P[P.length - 1].x, P[P.length - 1].y);
    x.stroke(); x.globalAlpha = 1;
  }

  /* ----- fill bucket (scanline flood fill) ----- */
  _fill(sx, sy) {
    const { W, H } = this;
    if (sx < 0 || sy < 0 || sx >= W || sy >= H) return false;
    const img = this.ctx.getImageData(0, 0, W, H), d = img.data;
    const hex = this.color.replace('#', '');
    const fr = parseInt(hex.slice(0, 2), 16), fg = parseInt(hex.slice(2, 4), 16), fb = parseInt(hex.slice(4, 6), 16);
    const i0 = (sy * W + sx) * 4, tr = d[i0], tg = d[i0 + 1], tb = d[i0 + 2], ta = d[i0 + 3];
    if (Math.abs(tr - fr) < 3 && Math.abs(tg - fg) < 3 && Math.abs(tb - fb) < 3) return false;
    const TOL = 48;
    const match = (i) => Math.abs(d[i] - tr) <= TOL && Math.abs(d[i + 1] - tg) <= TOL && Math.abs(d[i + 2] - tb) <= TOL && Math.abs(d[i + 3] - ta) <= TOL;
    const seen = new Uint8Array(W * H), stack = [sx, sy];
    while (stack.length) {
      const cy = stack.pop(), cx = stack.pop();
      let lx = cx;
      while (lx >= 0 && !seen[cy * W + lx] && match((cy * W + lx) * 4)) lx--;
      lx++;
      let up = false, down = false;
      for (let xx = lx; xx < W && !seen[cy * W + xx] && match((cy * W + xx) * 4); xx++) {
        const idx = cy * W + xx; seen[idx] = 1;
        d[idx * 4] = fr; d[idx * 4 + 1] = fg; d[idx * 4 + 2] = fb; d[idx * 4 + 3] = 255;
        if (cy > 0) {
          const m = !seen[idx - W] && match((idx - W) * 4);
          if (m && !up) { stack.push(xx, cy - 1); up = true; } else if (!m) up = false;
        }
        if (cy < H - 1) {
          const m = !seen[idx + W] && match((idx + W) * 4);
          if (m && !down) { stack.push(xx, cy + 1); down = true; } else if (!m) down = false;
        }
      }
    }
    this.ctx.putImageData(img, 0, 0);
    return true;
  }

  /* ----- izvoz (smanjeno za slanje preko mreže) ----- */
  exportData() {
    const s = Math.min(1, 900 / Math.max(this.W, this.H));
    const c = document.createElement('canvas'); c.width = Math.round(this.W * s); c.height = Math.round(this.H * s);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.imageSmoothingQuality = 'high'; x.drawImage(this.canvas, 0, 0, c.width, c.height);
    let d = c.toDataURL('image/webp', 0.85);
    if (!d.startsWith('data:image/webp')) d = c.toDataURL('image/png');
    if (d.length > 2300000) d = c.toDataURL('image/jpeg', 0.8);
    return d;
  }
}
