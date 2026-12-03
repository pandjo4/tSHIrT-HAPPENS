// Drawing editor: HTML5 canvas, Pointer Events, prava historija poteza (undo/redo), oštro na svim DPR-ovima.
//
// Crtež je lista operacija (`ops`): poteza četkom/gumicom i "clear" operacija. Prikaz se uvijek može
// ponovo iscrtati iz te liste, pa resize, undo i redo nikad ne kvare crtež.

import { h } from './ui.js';

const LOGICAL = 800; // logične koordinate platna (neovisno od veličine na ekranu)
const EXPORT_SIZES = [512, 384, 256];
const EXPORT_MAX_BYTES = 230 * 1024; // server prihvata do 250 KB

export const PALETTE = [
  '#111111', '#ffffff', '#e63946', '#ff8a1f', '#ffd60a', '#2ecc71', '#2f7bff', '#8a4dff',
  '#ff5fb7', '#8b5a2b', '#14b8a6', '#5ac8fa', '#8e8e93', '#7a1f2b', '#1e2a78', '#a3e635',
];
const SIZES = [{ px: 6, label: 'Tanko' }, { px: 14, label: 'Srednje' }, { px: 28, label: 'Debelo' }, { px: 56, label: 'Vrlo debelo' }];

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function applyStyle(ctx, op) {
  ctx.globalCompositeOperation = op.tool === 'eraser' ? 'destination-out' : 'source-over';
  ctx.strokeStyle = op.tool === 'eraser' ? '#000' : op.color;
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineWidth = op.size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

/** Cijeli potez iz liste tačaka (glatke krive kroz sredine segmenata). */
function drawStroke(ctx, op) {
  const p = op.points;
  applyStyle(ctx, op);
  if (p.length === 1) {
    ctx.beginPath();
    ctx.arc(p[0].x, p[0].y, op.size / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.beginPath();
  ctx.moveTo(p[0].x, p[0].y);
  for (let i = 1; i < p.length - 1; i++) {
    const m = mid(p[i], p[i + 1]);
    ctx.quadraticCurveTo(p[i].x, p[i].y, m.x, m.y);
  }
  ctx.lineTo(p[p.length - 1].x, p[p.length - 1].y);
  ctx.stroke();
}

function render(ctx, ops, scale, width, height) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  for (const op of ops) {
    if (op.type === 'clear') { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, width, height); ctx.setTransform(scale, 0, 0, scale, 0, 0); }
    else drawStroke(ctx, op);
  }
  ctx.globalCompositeOperation = 'source-over';
}

export class DrawingEditor {
  /** @param opts.onClearRequest async () => boolean (potvrda prije brisanja), opts.onPreview(dataUrl) */
  constructor(opts = {}) {
    this.opts = opts;
    this.ops = [];
    this.redoStack = [];
    this.current = null;
    this.tool = 'brush';
    this.color = PALETTE[0];
    this.size = SIZES[1].px;
    this.build();
  }

  build() {
    this.canvas = h('canvas', { class: 'draw-canvas', 'aria-label': 'Površina za crtanje' });
    this.ctx = this.canvas.getContext('2d');
    this.wrap = h('div', { class: 'draw-wrap' }, this.canvas);

    this.toolButtons = {
      brush: h('button', { type: 'button', class: 'tool-btn', onclick: () => this.setTool('brush') }, 'Četka'),
      eraser: h('button', { type: 'button', class: 'tool-btn', onclick: () => this.setTool('eraser') }, 'Gumica'),
    };
    this.undoBtn = h('button', { type: 'button', class: 'tool-btn', onclick: () => this.undo() }, '↶ Undo');
    this.redoBtn = h('button', { type: 'button', class: 'tool-btn', onclick: () => this.redo() }, '↷ Redo');
    this.clearBtn = h('button', { type: 'button', class: 'tool-btn tool-danger', onclick: () => this.requestClear() }, 'Očisti');
    this.previewBtn = h('button', { type: 'button', class: 'tool-btn', onclick: () => this.preview() }, 'Preview');

    this.swatches = PALETTE.map((color) => {
      const b = h('button', { type: 'button', class: 'swatch', 'aria-label': `Boja ${color}`, onclick: () => this.setColor(color) });
      b.style.background = color;
      return b;
    });
    this.sizeButtons = SIZES.map((s) => {
      const dot = h('i', {});
      dot.style.width = dot.style.height = `${Math.max(4, s.px / 2.4)}px`;
      return h('button', { type: 'button', class: 'size-btn', 'aria-label': s.label, title: s.label, onclick: () => this.setSize(s.px) }, dot);
    });
    this.indicator = h('div', { class: 'tool-indicator', 'aria-hidden': 'true' }, h('i', {}));

    this.toolbar = h('div', { class: 'draw-toolbar' },
      h('div', { class: 'tool-row' }, this.toolButtons.brush, this.toolButtons.eraser, this.undoBtn, this.redoBtn, this.clearBtn, this.previewBtn),
      h('div', { class: 'tool-row tool-row-colors' }, this.indicator, h('div', { class: 'swatches' }, this.swatches)),
      h('div', { class: 'tool-row' }, h('span', { class: 'label' }, 'Debljina'), ...this.sizeButtons));
    this.root = h('div', { class: 'editor' }, this.wrap, this.toolbar);

    // Pointer Events: miš, dodir i olovka. touch-action:none (CSS) sprečava skrolanje stranice tokom crtanja.
    this.canvas.addEventListener('pointerdown', (e) => this.down(e));
    this.canvas.addEventListener('pointermove', (e) => this.move(e));
    this.canvas.addEventListener('pointerup', (e) => this.up(e));
    this.canvas.addEventListener('pointercancel', (e) => this.up(e));
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.keyHandler = (e) => {
      if (!this.root.isConnected || !(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) { e.preventDefault(); this.undo(); }
      else if (key === 'y' || (key === 'z' && e.shiftKey)) { e.preventDefault(); this.redo(); }
    };
    document.addEventListener('keydown', this.keyHandler);

    // Promjena veličine/orijentacije: platno se prilagodi, crtež se iscrta iz historije (ništa se ne gubi).
    if ('ResizeObserver' in window) {
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(this.wrap);
    }
    this.refreshUi();
  }

  destroy() {
    document.removeEventListener('keydown', this.keyHandler);
    if (this.observer) this.observer.disconnect();
  }

  // ---------- Veličina i iscrtavanje ----------

  resize() {
    const css = Math.round(this.wrap.clientWidth);
    if (!css) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const px = Math.round(css * dpr);
    if (this.canvas.width !== px) {
      this.canvas.width = px;
      this.canvas.height = px;
    }
    this.canvas.style.height = `${css}px`;
    this.redraw();
  }

  redraw() {
    render(this.ctx, this.ops, this.canvas.width / LOGICAL, this.canvas.width, this.canvas.height);
  }

  // ---------- Pointer događaji ----------

  point(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * LOGICAL, y: ((e.clientY - rect.top) / rect.height) * LOGICAL };
  }

  down(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    this.canvas.setPointerCapture(e.pointerId); // potez se nastavlja i kad miš izađe izvan platna
    this.current = { type: 'stroke', tool: this.tool, color: this.color, size: this.size, points: [this.point(e)], pointerId: e.pointerId };
    this.redoStack = [];
    const scale = this.canvas.width / LOGICAL;
    this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawStroke(this.ctx, this.current);
    this.ctx.globalCompositeOperation = 'source-over';
  }

  move(e) {
    const cur = this.current;
    if (!cur || cur.pointerId !== e.pointerId) return;
    e.preventDefault();
    // Koalescirani događaji daju glatke linije i pri brzom crtanju.
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of events.length ? events : [e]) {
      const p = this.point(ev);
      const last = cur.points[cur.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) < 0.6) continue;
      cur.points.push(p);
      this.drawLatestSegment(cur);
    }
  }

  drawLatestSegment(op) {
    const p = op.points;
    const n = p.length;
    if (n < 2) return;
    const scale = this.canvas.width / LOGICAL;
    this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
    applyStyle(this.ctx, op);
    this.ctx.beginPath();
    if (n === 2) {
      this.ctx.moveTo(p[0].x, p[0].y);
      const m = mid(p[0], p[1]);
      this.ctx.lineTo(m.x, m.y);
    } else {
      const from = mid(p[n - 3], p[n - 2]);
      const to = mid(p[n - 2], p[n - 1]);
      this.ctx.moveTo(from.x, from.y);
      this.ctx.quadraticCurveTo(p[n - 2].x, p[n - 2].y, to.x, to.y);
    }
    this.ctx.stroke();
    this.ctx.globalCompositeOperation = 'source-over';
  }

  up(e) {
    const cur = this.current;
    if (!cur || cur.pointerId !== e.pointerId) return;
    this.current = null;
    const { pointerId, ...op } = cur;
    this.ops.push(op);
    this.redraw(); // konačni oblik poteza (identičan onome što će biti pri svakom sljedećem iscrtavanju)
    this.refreshUi();
  }

  // ---------- Historija ----------

  undo() {
    if (!this.ops.length || this.current) return;
    this.redoStack.push(this.ops.pop());
    this.redraw();
    this.refreshUi();
  }

  redo() {
    if (!this.redoStack.length || this.current) return;
    this.ops.push(this.redoStack.pop());
    this.redraw();
    this.refreshUi();
  }

  /** Brisanje je operacija u historiji, pa se može poništiti. */
  clear() {
    if (!this.hasInk()) return;
    this.ops.push({ type: 'clear' });
    this.redoStack = [];
    this.redraw();
    this.refreshUi();
  }

  async requestClear() {
    if (!this.hasInk()) return;
    const ok = this.opts.onClearRequest ? await this.opts.onClearRequest() : true;
    if (ok) this.clear();
  }

  /** Novi prazan crtež nakon slanja. */
  reset() {
    this.ops = [];
    this.redoStack = [];
    this.current = null;
    this.redraw();
    this.refreshUi();
  }

  hasInk() {
    for (let i = this.ops.length - 1; i >= 0; i--) {
      if (this.ops[i].type === 'clear') return false;
      if (this.ops[i].tool !== 'eraser') return true;
    }
    return false;
  }

  // ---------- Alati ----------

  setTool(tool) { this.tool = tool; this.refreshUi(); }
  setColor(color) { this.color = color; this.tool = 'brush'; this.refreshUi(); }
  setSize(size) { this.size = size; this.refreshUi(); }

  refreshUi() {
    for (const [name, btn] of Object.entries(this.toolButtons)) btn.setAttribute('aria-pressed', String(this.tool === name));
    this.swatches.forEach((b, i) => b.setAttribute('aria-pressed', String(this.tool === 'brush' && PALETTE[i] === this.color)));
    this.sizeButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(SIZES[i].px === this.size)));
    this.undoBtn.disabled = !this.ops.length;
    this.redoBtn.disabled = !this.redoStack.length;
    this.clearBtn.disabled = !this.hasInk();
    this.previewBtn.disabled = !this.hasInk();
    const dot = this.indicator.firstElementChild;
    const d = Math.max(6, Math.min(34, this.size * 0.7));
    dot.style.width = dot.style.height = `${d}px`;
    dot.style.background = this.tool === 'eraser' ? 'transparent' : this.color;
    dot.style.border = this.tool === 'eraser' ? '2px dashed #fff' : '1px solid rgba(255,255,255,.4)';
    this.indicator.title = this.tool === 'eraser' ? 'Gumica' : `Boja ${this.color}`;
    if (this.opts.onChange) this.opts.onChange(this.hasInk());
  }

  // ---------- Izvoz ----------

  /** PNG data URL s prozirnom pozadinom, ili null ako je crtež prazan. Smanjuje rezoluciju ako je prevelik. */
  exportPng() {
    for (const size of EXPORT_SIZES) {
      const off = document.createElement('canvas');
      off.width = size;
      off.height = size;
      const octx = off.getContext('2d');
      render(octx, this.ops, size / LOGICAL, size, size);
      if (size === EXPORT_SIZES[0]) {
        const data = octx.getImageData(0, 0, size, size).data;
        let ink = false;
        for (let i = 3; i < data.length; i += 4) { if (data[i] !== 0) { ink = true; break; } }
        if (!ink) return null;
      }
      const url = off.toDataURL('image/png');
      if ((url.length * 3) / 4 <= EXPORT_MAX_BYTES) return url;
    }
    return null;
  }

  preview() {
    const url = this.exportPng();
    if (url && this.opts.onPreview) this.opts.onPreview(url);
  }
}
