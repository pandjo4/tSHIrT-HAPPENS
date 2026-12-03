// Vizuelni efekti: konfete, plutajući iznosi novca, animacija brojača. Poštuju prefers-reduced-motion.

import { h } from './ui.js';
import { getSettings } from './settings.js';

const reducedMotion = () => getSettings().reduceMotion || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

export function confetti(durationMs = 4500) {
  if (reducedMotion()) return;
  const canvas = h('canvas', { class: 'confetti' });
  document.body.append(canvas);
  const ctx = canvas.getContext('2d');
  const resize = () => { canvas.width = window.innerWidth; canvas.height = window.innerHeight; };
  resize();
  const colors = ['#8a6bff', '#4ea8ff', '#ff4fd8', '#ff9a3d', '#4ade80', '#ffd60a'];
  const pieces = Array.from({ length: 160 }, () => ({
    x: Math.random() * canvas.width, y: -20 - Math.random() * canvas.height * 0.6,
    w: 6 + Math.random() * 8, hgt: 8 + Math.random() * 10, vy: 2 + Math.random() * 4, vx: -1.5 + Math.random() * 3,
    rot: Math.random() * Math.PI, vr: -0.2 + Math.random() * 0.4, color: colors[Math.floor(Math.random() * colors.length)],
  }));
  const start = performance.now();
  const frame = (now) => {
    const t = now - start;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of pieces) {
      p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = Math.max(0, 1 - Math.max(0, t - durationMs + 800) / 800);
      ctx.fillRect(-p.w / 2, -p.hgt / 2, p.w, p.hgt);
      ctx.restore();
    }
    if (t < durationMs) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}

/** Tekst koji se diže iz elementa (npr. "+100 INK"). */
export function floatText(text, anchor, cls = '') {
  const rect = anchor ? anchor.getBoundingClientRect() : { left: window.innerWidth / 2, top: window.innerHeight / 2, width: 0 };
  const el = h('div', { class: `float-text ${cls}` }, text);
  el.style.left = `${rect.left + rect.width / 2}px`;
  el.style.top = `${rect.top}px`;
  document.body.append(el);
  setTimeout(() => el.remove(), 1700);
}

/** Brojač koji "naraste" od stare do nove vrijednosti. */
export function countUp(el, from, to, ms = 700) {
  if (reducedMotion() || from === to) { el.textContent = String(to); return; }
  const start = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - start) / ms);
    el.textContent = String(Math.round(from + (to - from) * (1 - (1 - k) * (1 - k))));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Male reakcije publike: emoji koji se dižu s dna ekrana nakon borbe. */
export function crowdReaction(count, emojis = ['👏', '🔥', '😂', '😮', '🤯', '🎉']) {
  if (reducedMotion()) return;
  for (let i = 0; i < count; i++) {
    const el = h('div', { class: 'crowd-emoji' }, emojis[Math.floor(Math.random() * emojis.length)]);
    el.style.left = `${5 + Math.random() * 90}%`;
    el.style.animationDelay = `${Math.random() * 0.9}s`;
    el.style.fontSize = `${1.4 + Math.random() * 1.2}rem`;
    document.body.append(el);
    setTimeout(() => el.remove(), 3200);
  }
}
