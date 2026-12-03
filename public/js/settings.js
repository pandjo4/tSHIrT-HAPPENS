// Postavke (pristupačnost i zvuk) + kratko objašnjenje igre. Postavke se pamte u browseru.

import { h, openModal } from './ui.js';

const KEY = 'shirt.settings';
const DEFAULTS = { sfx: true, music: true, volume: 0.2, reduceMotion: false, bigText: false };
let current = { ...DEFAULTS };
try { current = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* oštećene postavke: koristi zadane */ }
const listeners = new Set();

export const getSettings = () => current;
export const onSettingsChange = (fn) => listeners.add(fn);

export function applySettings() {
  document.documentElement.classList.toggle('reduce-motion', current.reduceMotion);
  document.documentElement.classList.toggle('big-text', current.bigText);
}

function set(key, value) {
  current = { ...current, [key]: value };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* privatni mod */ }
  applySettings();
  listeners.forEach((fn) => fn(current));
}

function toggleRow(key, label, hint) {
  const input = h('input', { type: 'checkbox', checked: !!current[key], id: `set-${key}` });
  input.addEventListener('change', () => set(key, input.checked));
  return h('label', { class: 'setting-row', for: `set-${key}` }, h('span', {}, h('strong', {}, label), hint ? h('small', { class: 'muted' }, hint) : null), input);
}

export function openSettings() {
  const volume = h('input', { type: 'range', min: 0, max: 100, value: Math.round(current.volume * 100), id: 'set-volume', 'aria-label': 'Glasnoća muzike' });
  volume.addEventListener('input', () => set('volume', Number(volume.value) / 100));
  openModal({
    title: 'Postavke',
    body: h('div', { class: 'settings' },
      toggleRow('sfx', 'Zvučni efekti', 'Klikovi, glasanje, pobjede'),
      toggleRow('music', 'Muzika u pozadini', 'Kreće tek nakon prvog klika'),
      h('label', { class: 'setting-row', for: 'set-volume' }, h('span', {}, h('strong', {}, 'Glasnoća muzike')), volume),
      toggleRow('reduceMotion', 'Smanji animacije', 'Bez konfeta, lebdećih efekata i trzaja'),
      toggleRow('bigText', 'Veći tekst', 'Povećava slova u cijeloj igri')),
  });
}

export function openHowTo() {
  const step = (n, title, text) => h('li', {}, h('b', {}, `${n}. ${title}`), h('span', { class: 'muted' }, text));
  openModal({
    title: 'Kako se igra',
    body: h('ol', { class: 'howto' },
      step(1, 'Slogani (60 s)', 'Svi pišu što luđe slogane, do 8 po igraču. Svaki valjan slogan nosi INK.'),
      step(2, 'Crteži (90 s)', 'Svi crtaju, do 5 crteža po igraču. Crteži se kombinuju s tuđim sloganima.'),
      step(3, 'Majice', 'Server napravi majice (slogan + crtež) i podijeli ih igračima. Možeš promijeniti font svojih majica.'),
      step(4, 'Borbe', 'Dvije majice se bore, a glasati mogu svi — čak i vlasnici majica i autori slogana/crteža. Pobjednička majica ostaje u igri.'),
      step(5, 'Hot Streak', 'Majica koja pobjeđuje više puta zaredom nosi HOT STREAK i vlasniku donosi sve veće nagrade.'),
      step(6, 'Turnir', 'Pobjednici rundi se bore u finalu (2 runde) ili u polufinalima pa finalu (4 runde). Najviše INK-a na kraju sabira najbolji igrač, a šampion je majica.')),
  });
}
