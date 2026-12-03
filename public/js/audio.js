// Zvučni efekti generisani Web Audio API-jem (bez fajlova i vanjskih API-ja).
// Ništa se ne pušta automatski pri učitavanju; mute se pamti tokom sesije (po tabu).

import { getSettings, onSettingsChange } from './settings.js';

const MUTE_KEY = 'shirt.muted';
let ctx = null;
let muted = sessionStorage.getItem(MUTE_KEY) === '1';

function audio() {
  if (muted || !getSettings().sfx) return null;
  if (!ctx) {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

/** Jedan ton s kratkom envelope (sprečava klikove). */
function tone({ freq, dur = 0.12, type = 'sine', vol = 0.1, slide = 0, delay = 0 }) {
  const ac = audio();
  if (!ac) return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.03);
}

const seq = (notes, { type = 'triangle', vol = 0.1, step = 0.09, dur = 0.14 } = {}) =>
  notes.forEach((freq, i) => tone({ freq, type, vol, dur, delay: i * step }));

export const sfx = {
  click: () => tone({ freq: 520, dur: 0.05, type: 'square', vol: 0.04 }),
  error: () => tone({ freq: 180, dur: 0.18, type: 'sawtooth', vol: 0.06, slide: -60 }),
  tick: () => tone({ freq: 880, dur: 0.05, type: 'square', vol: 0.035 }),
  submit: () => seq([523, 784], { step: 0.07, dur: 0.1 }),
  drawSubmit: () => seq([392, 523, 659], { step: 0.07, dur: 0.1 }),
  print: () => { for (let i = 0; i < 6; i++) tone({ freq: 140 + (i % 2) * 40, dur: 0.07, type: 'square', vol: 0.03, delay: i * 0.12 }); },
  enter: () => { tone({ freq: 110, dur: 0.35, type: 'sawtooth', vol: 0.07, slide: 160 }); tone({ freq: 330, dur: 0.2, type: 'square', vol: 0.04, delay: 0.25 }); },
  vote: () => seq([660, 880], { type: 'sine', step: 0.06, dur: 0.1 }),
  coin: () => seq([988, 1319], { type: 'square', vol: 0.04, step: 0.06, dur: 0.1 }),
  win: () => seq([523, 659, 784, 1047], { step: 0.1, dur: 0.18 }),
  streak: () => seq([392, 523, 659, 784, 1047], { type: 'sawtooth', vol: 0.06, step: 0.07, dur: 0.14 }),
  finale: () => { seq([523, 659, 784, 1047, 784, 1047, 1319], { step: 0.13, dur: 0.24, vol: 0.12 }); seq([262, 330, 392], { type: 'sine', step: 0.4, dur: 0.6, vol: 0.06 }); },
};

// ---------- Muzika u pozadini ----------
// Ne kreće sama pri učitavanju stranice: tek nakon prvog klika/dodira (i tako browseri traže).
let music = null;
let gestureSeen = false;

export function syncMusic() {
  const prefs = getSettings();
  if (!muted && prefs.music && gestureSeen) {
    if (!music) {
      music = new Audio('assets/audio/background.mp3');
      music.loop = true;
      music.preload = 'none';
    }
    music.volume = prefs.volume;
    music.play().catch(() => {});
  } else if (music) {
    music.pause();
  }
}

/** Poziva se jednom pri pokretanju aplikacije. */
export function armMusic() {
  const start = () => {
    gestureSeen = true;
    syncMusic();
    document.removeEventListener('pointerdown', start);
    document.removeEventListener('keydown', start);
  };
  document.addEventListener('pointerdown', start);
  document.addEventListener('keydown', start);
  onSettingsChange(syncMusic);
}

export function isMuted() { return muted; }

export function toggleMuted() {
  muted = !muted;
  sessionStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  syncMusic();
  if (!muted) sfx.click();
  return muted;
}
