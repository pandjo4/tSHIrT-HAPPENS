// Zajedničke UI komponente: DOM helper, ekrani, toast, modal, avatar, kopiranje.
// Korisnički tekst se UVIJEK ubacuje preko textContent / createTextNode, nikad preko innerHTML.

import { ICONS } from './icons.js';

export const $ = (id) => document.getElementById(id);

export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'for') node.htmlFor = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key.startsWith('aria-') || key.startsWith('data-') || key === 'role') node.setAttribute(key, value === true ? '' : value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function showScreen(name) {
  const targetId = `screen-${name}`;
  const target = $(targetId);
  if (!target) return;
  // State packets arrive repeatedly during a game. Do not reset scroll unless
  // the user actually changes screens; doing so made the page jump to the top.
  if (!target.hidden && [...document.querySelectorAll('.screen')].every((el) => el === target || el.hidden)) return;
  document.querySelectorAll('.screen').forEach((el) => { el.hidden = el !== target; });
  window.scrollTo({ top: 0, behavior: 'instant' });
}

export function setConnection(online) {
  $('conn-banner').hidden = online;
}

export function toast(message, type = 'info') {
  const el = h('div', { class: `toast toast-${type}` }, message);
  $('toasts').append(el);
  setTimeout(() => el.classList.add('toast-out'), 3200);
  setTimeout(() => el.remove(), 3700);
}

/** Avatar igrača: slika iz public/assets/icons/; ako se ne učita, obojeni krug s prvim slovom. */
export function avatar(iconId, size = 56) {
  const icon = ICONS[iconId];
  const el = h('div', { class: 'avatar', 'aria-hidden': 'true' });
  el.style.setProperty('--size', `${size}px`);
  if (!icon) return el;
  const img = h('img', { alt: '', draggable: false, src: `assets/icons/${icon.file}` });
  img.addEventListener('error', () => {
    el.classList.remove('has-img');
    el.classList.add('avatar-letter');
    el.style.background = icon.bg;
    el.textContent = icon.label[0];
  }, { once: true });
  el.classList.add('has-img');
  el.append(img);
  return el;
}

export function confirmModal({ title, text, confirmLabel = 'Potvrdi', cancelLabel = 'Odustani' }) {
  return new Promise((resolve) => {
    const previouslyFocused = document.activeElement;
    const close = (result) => {
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
      if (previouslyFocused && previouslyFocused.focus) previouslyFocused.focus();
      resolve(result);
    };
    const onKey = (e) => { if (e.key === 'Escape') close(false); };
    const confirmBtn = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => close(true) }, confirmLabel);
    const backdrop = h('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === backdrop) close(false); } },
      h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('h2', {}, title),
        h('p', {}, text),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => close(false) }, cancelLabel),
          confirmBtn)));
    document.addEventListener('keydown', onKey);
    $('modal-root').append(backdrop);
    confirmBtn.focus();
  });
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = h('textarea', { value: text, readOnly: true });
    area.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
    document.body.append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    area.remove();
    return ok;
  }
}

/** Opći modal sa sadržajem (npr. turnirska tabela, rezultati). Vraća funkciju za zatvaranje. */
export function openModal({ title, body, wide = false }) {
  const previouslyFocused = document.activeElement;
  const close = () => {
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    if (previouslyFocused && previouslyFocused.focus) previouslyFocused.focus();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const closeBtn = h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, 'Zatvori');
  const backdrop = h('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === backdrop) close(); } },
    h('div', { class: `modal${wide ? ' modal-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', {}, title), body, h('div', { class: 'modal-actions' }, closeBtn)));
  document.addEventListener('keydown', onKey);
  $('modal-root').append(backdrop);
  closeBtn.focus();
  return close;
}
