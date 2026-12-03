'use strict';
/* Background music: jedan kontinuirani sloj kroz sve faze igre.
   - glasnoća 0–100 (početno 25), mute/unmute pamti zadnju glasnoću prije mute-a
   - stanje se pamti u localStorage (preživi refresh / reconnect)
   - autoplay: pokušaj odmah; ako browser blokira, kreće na prvu interakciju
   - nikad ne baca grešku korisniku i ne dira gameplay/mrežu
   Fajl: public/audio/background.mp3 */
const Music = (() => {
  const SRC = 'audio/background.mp3';
  const K_VOL = 'dr_music_vol', K_LAST = 'dr_music_last';
  const DEFAULT = 25, GESTURES = ['pointerdown', 'touchend', 'keydown', 'click'];
  const clamp = (v) => Math.max(0, Math.min(100, Math.round(+v) || 0));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : clamp(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, String(v)); } catch { /* privatni mod – ignoriši */ } },
  };

  let vol = store.get(K_VOL, DEFAULT);          // trenutna glasnoća (0 = mutirano)
  let last = store.get(K_LAST, DEFAULT) || DEFAULT; // zadnja glasnoća > 0 (vraća se na unmute)
  let audio = null, ctx = null, gain = null, failed = false, armed = false, wanted = false;
  let el, btn, pop, range, valEl, iconKey = '', closeT = 0;

  /* ---------- audio ---------- */
  function volumeSettable(a) { try { a.volume = 0.5; return a.volume === 0.5; } catch { return false; } }
  function setup() {
    try {
      audio = new Audio();
      audio.loop = true; audio.preload = 'auto';
      audio.addEventListener('error', () => fail());
      audio.addEventListener('playing', check);
      audio.src = SRC;
      // iOS ne dozvoljava audio.volume – tamo glasnoću radimo preko GainNode-a
      if (!volumeSettable(audio)) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          ctx = new AC();
          gain = ctx.createGain();
          ctx.createMediaElementSource(audio).connect(gain);
          gain.connect(ctx.destination);
          ctx.addEventListener('statechange', check);
          audio.volume = 1;
        }
      }
    } catch { audio = null; ctx = gain = null; fail(); }
  }
  function applyVolume() {
    const g = vol / 100;
    try {
      if (gain) gain.gain.setTargetAtTime(g, ctx.currentTime, 0.015);
      else if (audio) audio.volume = g;
    } catch { /* ignoriši */ }
  }
  const playing = () => !!audio && !audio.paused && !(ctx && ctx.state !== 'running');
  function fail() {
    failed = true; detach();
    if (el) { el.classList.add('na'); setTitle(); }
  }
  function tryPlay() {
    if (!audio || failed) return;
    wanted = true;
    try { if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); } catch { /* ignoriši */ }
    let p;
    try { p = audio.play(); } catch { return; }
    if (p && p.then) p.then(check, (e) => { if (e && e.name !== 'NotAllowedError' && e.name !== 'AbortError') fail(); });
  }
  /* čekanje prve interakcije (browser blokira autoplay prije toga) */
  function arm() { if (armed) return; armed = true; GESTURES.forEach((t) => document.addEventListener(t, onGesture, true)); }
  function detach() { if (!armed) return; armed = false; GESTURES.forEach((t) => document.removeEventListener(t, onGesture, true)); }
  function onGesture() { tryPlay(); }
  function check() { if (playing()) detach(); }

  /* ---------- stanje glasnoće ---------- */
  function setVolume(v) {
    vol = clamp(v);
    if (vol > 0) last = vol;
    store.set(K_VOL, vol); store.set(K_LAST, last);
    applyVolume(); render();
  }
  function toggleMute() {
    if (vol > 0) { last = vol; store.set(K_LAST, last); setVolume(0); }
    else setVolume(last || DEFAULT);
  }

  /* ---------- UI ---------- */
  const T = { mute: 'Isključi zvuk muzike', unmute: 'Uključi zvuk muzike' };
  function setTitle() {
    if (!btn) return;
    btn.title = failed ? 'Muzika nije dostupna (nedostaje audio/background.mp3)' : (vol === 0 ? T.unmute : T.mute);
  }
  function render() {
    if (!el) return;
    const key = vol === 0 ? 'volume-x' : vol < 50 ? 'volume-1' : 'volume-2';
    if (key !== iconKey) { iconKey = key; btn.innerHTML = UI.icon(key); }
    el.classList.toggle('muted', vol === 0);
    btn.setAttribute('aria-label', vol === 0 ? T.unmute : T.mute);
    btn.setAttribute('aria-pressed', vol === 0 ? 'true' : 'false');
    setTitle();
    range.value = vol; range.style.setProperty('--p', vol + '%');
    valEl.textContent = vol + '%';
  }
  function place() {
    const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    const left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8));
    let top = r.bottom + 6;
    if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 6);
    pop.style.left = left + 'px'; pop.style.top = top + 'px';
  }
  function openPop(ms) {
    clearTimeout(closeT);
    pop.classList.add('open'); place();
    if (ms) closeT = setTimeout(closePop, ms);
  }
  function closePop() { clearTimeout(closeT); pop.classList.remove('open'); }
  function closeSoon(ms = 500) { clearTimeout(closeT); closeT = setTimeout(closePop, ms); }

  function build() {
    el = document.createElement('div');
    el.className = 'music'; el.id = 'music';
    el.setAttribute('role', 'group'); el.setAttribute('aria-label', 'Muzika');
    el.innerHTML = `<button class="mbtn" type="button"></button>
      <div class="mpop" role="group" aria-label="Glasnoća muzike">
        <button class="mstep" type="button" data-d="-5" aria-label="Smanji glasnoću">${UI.icon('minus')}</button>
        <input class="mrange" type="range" min="0" max="100" step="1" aria-label="Glasnoća muzike">
        <button class="mstep" type="button" data-d="5" aria-label="Pojačaj glasnoću">${UI.icon('plus')}</button>
        <b class="mval">0%</b>
      </div>`;
    btn = el.querySelector('.mbtn'); pop = el.querySelector('.mpop');
    range = el.querySelector('.mrange'); valEl = el.querySelector('.mval');

    btn.addEventListener('click', () => { toggleMute(); tryPlay(); openPop(3500); });
    range.addEventListener('input', () => { setVolume(range.value); tryPlay(); openPop(3500); });
    pop.querySelectorAll('.mstep').forEach((b) => b.addEventListener('click', () => { setVolume(vol + +b.dataset.d); tryPlay(); openPop(3500); }));

    // desktop: hover otvara klizač; tipkovnica: fokus otvara; dodir: otvara se nakon tapa na zvučnik
    if (matchMedia('(hover:hover)').matches) {
      el.addEventListener('mouseenter', () => openPop(0));
      el.addEventListener('mouseleave', () => closeSoon());
      pop.addEventListener('mouseenter', () => clearTimeout(closeT));
    }
    el.addEventListener('focusin', (e) => { if (e.target.matches && e.target.matches(':focus-visible')) openPop(0); });
    el.addEventListener('focusout', (e) => { if (!el.contains(e.relatedTarget)) closeSoon(150); });
    document.addEventListener('pointerdown', (e) => { if (!el.contains(e.target)) closePop(); }, true);
    addEventListener('resize', closePop);
    addEventListener('scroll', closePop, true);
    render();
    if (failed) el.classList.add('na');
  }

  /* kontrola se seli u slot trenutnog ekrana (zaglavlje); ako ga nema, lebdi gore desno */
  function mount() {
    if (!el) return;
    const slot = document.querySelector('[data-music-slot]');
    if (slot) { if (el.parentNode !== slot) slot.appendChild(el); el.classList.add('inline'); }
    else { if (el.parentNode !== document.body) document.body.appendChild(el); el.classList.remove('inline'); }
    closePop();
  }

  function init() {
    if (el) return;
    setup(); build(); applyVolume(); mount();
    if (audio && !failed) { arm(); tryPlay(); }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && wanted && audio && audio.paused && !failed) tryPlay();
    });
  }

  return { init, mount };
})();
