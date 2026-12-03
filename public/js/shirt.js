// Prikaz majice: SVG oblik s tkaninom, crtež i slogan (automatski skaliran da stane u površinu za štampu).
// Slogan se ubacuje isključivo preko textContent.

import { h } from './ui.js';

export const FONT_LABELS = { display: 'Bold', hand: 'Rukopis', comic: 'Strip' };
const FONT_STACKS = {
  display: "'SH Anton', Impact, 'Arial Black', sans-serif",
  hand: "'SH Caveat', 'Segoe Script', 'Bradley Hand', cursive",
  comic: "'SH Bangers', 'Comic Sans MS', 'Chalkboard SE', cursive",
};
const SHIRT_PATH = 'M60 22L18 54l22 36 20-14v106h80V76l20 14 22-36-42-32c-10 14-24 22-40 22S70 36 60 22z';

/** Smanjuje/povećava font dok se tekst ne uklopi u svoj okvir (bez odsijecanja). */
export function fitText(box) {
  const inner = box.firstElementChild;
  const maxH = box.clientHeight;
  const maxW = box.clientWidth;
  if (!inner || !maxH || !maxW) return;
  let lo = 6;
  let hi = Math.min(maxH, 60);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    box.style.fontSize = `${mid}px`;
    if (inner.offsetHeight <= maxH && inner.scrollWidth <= maxW + 1) lo = mid;
    else hi = mid - 1;
  }
  box.style.fontSize = `${lo}px`;
}

const refit = (root = document) => root.querySelectorAll('.shirt .shirt-slogan').forEach(fitText);
const observer = 'ResizeObserver' in window
  ? new ResizeObserver((entries) => entries.forEach((e) => { const box = e.target.querySelector('.shirt-slogan'); if (box) fitText(box); }))
  : null;
if (document.fonts) document.fonts.addEventListener('loadingdone', () => refit());

/**
 * @param shirt  { id, number, slogan, font, fabric, drawingUrl, wins, streak, eliminated }
 * @param opts   { mini: bez teksta slogana, hidden: majica još nije otkrivena (znak pitanja) }
 */
export function renderShirt(shirt, { mini = false, hidden = false } = {}) {
  const el = h('div', { class: `shirt${mini ? ' shirt-mini' : ''}${hidden ? ' shirt-hidden' : ''}` });
  el.innerHTML = `
    <svg class="shirt-body" viewBox="12 14 176 176" aria-hidden="true">
      <path class="shirt-fabric" d="${SHIRT_PATH}"/>
      <path d="${SHIRT_PATH}" fill="url(#shirt-weave)"/>
      <path d="${SHIRT_PATH}" fill="url(#shirt-shade)"/>
    </svg>
    <div class="shirt-print">
      <img class="shirt-art" alt="" draggable="false">
      <div class="shirt-slogan"><span></span></div>
    </div>
    <div class="shirt-tag" hidden></div>
    <div class="shirt-badge" hidden></div>
    <div class="shirt-q" aria-hidden="true">?</div>`; // statični markup, bez korisničkog sadržaja
  updateShirt(el, shirt);
  if (observer && !mini) observer.observe(el);
  return el;
}

/** Osvježava postojeći element (font, niz pobjeda, status) bez ponovnog građenja. */
export function updateShirt(el, shirt) {
  if (!shirt) return;
  el.style.setProperty('--fabric', shirt.fabric);
  const art = el.querySelector('.shirt-art');
  if (art.getAttribute('src') !== shirt.drawingUrl) art.setAttribute('src', shirt.drawingUrl);
  const box = el.querySelector('.shirt-slogan');
  box.firstElementChild.textContent = shirt.slogan;
  box.style.fontFamily = FONT_STACKS[shirt.font] || FONT_STACKS.display;
  el.dataset.font = shirt.font;
  el.classList.toggle('is-eliminated', !!shirt.eliminated);

  const tag = el.querySelector('.shirt-tag');
  tag.hidden = !shirt.number;
  tag.textContent = `#${shirt.number}${shirt.wins ? ` • ${shirt.wins}W` : ''}`;

  const badge = el.querySelector('.shirt-badge');
  const streak = shirt.streak || 0;
  badge.hidden = streak < 2;
  badge.textContent = `HOT STREAK ×${streak}`;
  badge.className = `shirt-badge streak-${Math.min(streak, 5)}`;
  if (el.isConnected) requestAnimationFrame(() => fitText(box));
}

/** Označava da je majica sada vidljiva i uklapa tekst nakon umetanja u DOM. */
export function fitAll(root) { requestAnimationFrame(() => refit(root)); }
