// Ulazna tačka klijenta: početni ekran, kreiranje/pridruživanje sobi, lobby, reconnect.

import { socket, emit, session } from './socket.js';
import { $, h, showScreen, toast, copyText, confirmModal, avatar, setConnection } from './ui.js';
import { ICONS, ICON_IDS } from './icons.js';
import { renderGame, resetGameView, showBracketModal, showScoresModal } from './game.js';
import { sfx, isMuted, toggleMuted, armMusic } from './audio.js';
import { applySettings, openSettings, openHowTo } from './settings.js';

const form = { mode: 'create', icon: null, taken: new Set(), lookupSeq: 0, busy: false };
let state = null;
let lastNotice; // id zadnje prikazane poruke sobe

const normalizeCode = (value) => value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

// ---------- Početni ekran i postavljanje profila ----------

function openSetup(mode, prefillCode = '') {
  form.mode = mode;
  form.icon = null;
  form.taken = new Set();
  $('setup-title').textContent = mode === 'create' ? 'Napravi sobu' : 'Uđi u sobu';
  $('setup-submit').textContent = mode === 'create' ? 'Napravi sobu' : 'Uđi u sobu';
  $('field-code').hidden = mode === 'create';
  $('input-code').value = prefillCode;
  $('input-name').value = localStorage.getItem('shirt.name') || '';
  $('code-error').textContent = '';
  $('setup-error').textContent = '';
  ensureIcon();
  showScreen('setup');
  if (mode === 'join' && prefillCode) lookupRoom();
}

function ensureIcon() {
  if (!form.icon) form.icon = ICON_IDS[Math.floor(Math.random() * ICON_IDS.length)];
  renderIconPicker();
}

function renderIconPicker() {
  const grid = $('icon-grid');
  grid.replaceChildren(...ICON_IDS.map((id) => {
    const taken = false;
    return h('button', {
      type: 'button',
      class: 'icon-btn',
      disabled: taken,
      'aria-pressed': String(form.icon === id),
      'aria-label': ICONS[id].label + (taken ? ' (zauzeto)' : ''),
      onclick: () => { form.icon = id; renderIconPicker(); },
    }, avatar(id, 66), h('span', {}, taken ? 'zauzeto' : ICONS[id].label));
  }));
}

async function lookupRoom() {
  const code = normalizeCode($('input-code').value);
  $('input-code').value = code;
  const err = $('code-error');
  if (code.length !== 6) {
    form.lookupSeq++;
    form.taken = new Set();
    err.textContent = '';
    ensureIcon();
    return;
  }
  const seq = ++form.lookupSeq;
  try {
    const info = await emit('room:info', { code });
    if (seq !== form.lookupSeq) return;
    form.taken = new Set(info.takenIcons);
    err.textContent = info.started ? 'Igra u ovoj sobi je već počela.' : info.full ? 'Soba je puna.' : '';
  } catch (e) {
    if (seq !== form.lookupSeq) return;
    form.taken = new Set();
    err.textContent = e.message;
  }
  ensureIcon();
}

async function submitSetup(event) {
  event.preventDefault();
  if (form.busy) return;
  const name = $('input-name').value.trim();
  const code = normalizeCode($('input-code').value);
  const setError = (msg) => { $('setup-error').textContent = msg; };
  setError('');
  if (!name) return setError('Upiši svoje ime.');
  if (!ICON_IDS.includes(form.icon)) {
    const available = ICON_IDS.filter((id) => !form.taken.has(id));
    form.icon = available[0] || null;
    renderIconPicker();
  }
  if (!ICON_IDS.includes(form.icon)) return setError('Nema dostupnih ikona. Osvježi sobu ili pokušaj ponovo.');
  if (form.mode === 'join' && code.length !== 6) return setError('Kod sobe ima 6 znakova.');

  form.busy = true;
  $('setup-submit').disabled = true;
  try {
    const res = form.mode === 'create'
      ? await emit('room:create', { name, icon: form.icon })
      : await emit('room:join', { code, name, icon: form.icon });
    session.save({ code: res.code, playerId: res.playerId, token: res.token });
    localStorage.setItem('shirt.name', name);
    // Ekran lobbyja se prikazuje kad stigne 'state' događaj.
  } catch (e) {
    setError(e.message);
    if (e.code === 'ICON_TAKEN' || e.code === 'ROOM_FULL' || e.code === 'GAME_STARTED') lookupRoom();
  } finally {
    form.busy = false;
    $('setup-submit').disabled = false;
  }
}

// ---------- Lobby ----------

function renderLobby(s) {
  const me = s.players.find((p) => p.id === s.you);
  const isHost = !!me && me.isHost;

  $('lobby-code').textContent = s.code;
  $('lobby-count').textContent =
    `${s.connectedCount} povezano • ${s.players.length}/${s.maxPlayers} igrača (najmanje ${s.minPlayers})`;

  $('player-grid').replaceChildren(...s.players.map((p) =>
    h('li', { class: `player-card${p.connected ? '' : ' is-offline'}` },
      avatar(p.icon, 56),
      h('div', { class: 'player-meta' },
        h('strong', {}, p.name),
        h('div', { class: 'tags' },
          p.isHost && h('span', { class: 'tag tag-host' }, 'HOST'),
          p.id === s.you && h('span', { class: 'tag' }, 'TI'),
          !p.connected && h('span', { class: 'tag tag-off' }, 'nije povezan'))))));

  const labels = { 2: ['QUICK', '2 glavne runde'], 4: ['GRAND', '4 glavne runde'] };
  $('rounds-picker').replaceChildren(...[2, 4].map((n) =>
    h('button', {
      type: 'button',
      class: 'seg-btn',
      'aria-pressed': String(s.settings.rounds === n),
      disabled: !isHost,
      onclick: () => emit('room:setRounds', { rounds: n }).catch((e) => toast(e.message, 'error')),
    }, h('b', {}, labels[n][0]), h('small', {}, labels[n][1]))));
  $('rounds-note').textContent = isHost ? 'Ti biraš format turnira.' : 'Format turnira bira host.';

  const sloganInput = $('slogan-seconds');
  const drawingInput = $('drawing-seconds');
  const studioInput = $('studio-seconds');
  if (document.activeElement !== sloganInput) sloganInput.value = s.settings.sloganSeconds ?? 60;
  if (document.activeElement !== drawingInput) drawingInput.value = s.settings.drawingSeconds ?? 90;
  if (document.activeElement !== studioInput) studioInput.value = s.settings.studioSeconds ?? 90;
  sloganInput.disabled = drawingInput.disabled = studioInput.disabled = !isHost;
  $('btn-save-durations').disabled = !isHost;
  $('durations-note').textContent = isHost
    ? 'Promjene se primjenjuju na svaku rundu pisanja i crtanja.'
    : 'Trajanje rundi podešava host.';

  const startBtn = $('btn-start');
  startBtn.disabled = !isHost || !s.canStart;
  $('start-hint').textContent = !isHost
    ? 'Čekamo da host pokrene igru…'
    : (s.startBlocker || 'Svi su spremni. Možeš pokrenuti igru!');
}

async function leaveRoom() {
  const ok = await confirmModal({
    title: 'Napustiti sobu?',
    text: 'Izaći ćeš iz lobbyja i oslobodit ćeš svoju ikonu.',
    confirmLabel: 'Napusti',
  });
  if (!ok) return;
  try { await emit('room:leave'); } catch { /* soba je možda već zatvorena */ }
  goHome();
}

function goHome(message, type = 'info') {
  session.clear();
  state = null;
  lastNotice = undefined;
  resetGameView();
  showScreen('home');
  if (message) toast(message, type);
}

// ---------- Veza i stanje ----------

function route(s) {
  state = s;
  if (lastNotice === undefined) lastNotice = s.notice ? s.notice.id : 0;
  else if (s.notice && s.notice.id !== lastNotice) { lastNotice = s.notice.id; toast(s.notice.text); }
  if (s.phase === 'LOBBY' || !s.game) {
    resetGameView();
    renderLobby(s);
    showScreen('lobby');
  } else {
    renderGame(s);
    showScreen('game');
  }
}

socket.on('state', route);

socket.on('connect', async () => {
  setConnection(true);
  const saved = session.load();
  if (!saved) return;
  try {
    await emit('session:resume', saved);
  } catch (e) {
    if (e.code === 'ALREADY_IN_ROOM') return;
    if (e.code === 'SESSION_INVALID' || e.code === 'ROOM_NOT_FOUND') goHome(e.message, 'error');
    else toast(e.message, 'error');
  }
});

socket.on('disconnect', () => setConnection(false));
socket.on('session:replaced', (d) => goHome(d.message, 'error'));
socket.on('room:closed', (d) => goHome(d.message, 'error'));

// ---------- Pokretanje ----------

function init() {
  $('btn-create').addEventListener('click', () => openSetup('create'));
  $('btn-join').addEventListener('click', () => openSetup('join'));
  $('btn-setup-back').addEventListener('click', () => showScreen('home'));
  $('setup-form').addEventListener('submit', submitSetup);
  $('input-code').addEventListener('input', lookupRoom);

  $('btn-copy-code').addEventListener('click', async () => {
    toast((await copyText(state.code)) ? 'Kod kopiran.' : 'Kopiranje nije uspjelo.', 'info');
  });
  $('btn-copy-link').addEventListener('click', async () => {
    const link = `${location.origin}/?room=${state.code}`;
    toast((await copyText(link)) ? 'Link za poziv kopiran.' : 'Kopiranje nije uspjelo.', 'info');
  });
  $('btn-save-durations').addEventListener('click', async () => {
    const sloganSeconds = Number($('slogan-seconds').value);
    const drawingSeconds = Number($('drawing-seconds').value);
    const studioSeconds = Number($('studio-seconds').value);
    if (![sloganSeconds, drawingSeconds, studioSeconds].every((n) => Number.isInteger(n) && n >= 15 && n <= 600)) {
      toast('Unesi cijeli broj sekundi između 15 i 600 za sve faze.', 'error');
      return;
    }
    try {
      await emit('room:setDurations', { sloganSeconds, drawingSeconds, studioSeconds });
      toast('Trajanje rundi je sačuvano.');
    } catch (e) { toast(e.message, 'error'); }
  });
  $('btn-start').addEventListener('click', () => {
    emit('game:start').catch((e) => toast(e.message, 'error'));
  });
  $('btn-leave').addEventListener('click', leaveRoom);
  $('btn-bracket').addEventListener('click', showBracketModal);
  $('btn-scores').addEventListener('click', showScoresModal);
  // Dugme "Napusti sobu" na završnom ekranu nastaje dinamički.
  document.addEventListener('click', (e) => {
    if (e.target.closest('#btn-leave-results')) leaveRoom();
    if (e.target.closest('.btn, .chip-btn, .tool-btn, .font-btn')) sfx.click();
  });
  document.querySelectorAll('.js-settings').forEach((b) => b.addEventListener('click', openSettings));
  document.querySelectorAll('.js-howto').forEach((b) => b.addEventListener('click', openHowTo));
  applySettings();
  armMusic();
  const muteBtn = $('btn-mute');
  const syncMute = () => { muteBtn.textContent = isMuted() ? '🔇' : '🔊'; muteBtn.setAttribute('aria-pressed', String(isMuted())); };
  muteBtn.addEventListener('click', () => { toggleMuted(); syncMute(); });
  syncMute();

  const invited = normalizeCode(new URLSearchParams(location.search).get('room') || '');
  if (session.load()) showScreen('loading');
  else if (invited) openSetup('join', invited);
  else showScreen('home');
}

init();
