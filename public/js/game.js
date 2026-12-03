// Prikaz igre: zaglavlje (naslov faze, timer, novac) i po jedan "view" za svaku fazu.
// View se gradi jednom po fazi (da se ne gubi tekst koji igrač upravo kuca ili crtež) i zatim samo ažurira.

import { emit } from './socket.js';
import { $, h, toast, avatar, confirmModal, openModal } from './ui.js';
import { renderShirt, updateShirt, fitAll, FONT_LABELS } from './shirt.js';
import { DrawingEditor } from './canvas.js';
import { sfx } from './audio.js';
import { confetti, countUp, crowdReaction } from './effects.js';

const S = { state: null, game: null, key: null, view: null, offset: 0, money: null, tickSecond: null, timerStarted: false };

const nameOf = (id) => (id ? (S.game.roster.find((r) => r.id === id) || {}).name || '?' : 'KUĆA');
const newId = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}${Math.random().toString(36).slice(2)}`);
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);

const REASONS = {
  VOTES: 'Odlučili su glasovi publike.',
  REVOTE: 'Ponovno glasanje je odlučilo.',
  WINS: 'Izjednačeno — pobjeđuje majica s više prethodnih pobjeda.',
  VOTES_TOTAL: 'Izjednačeno — pobjeđuje majica s više ukupno osvojenih glasova.',
  COIN: 'Potpuno izjednačeno — odlučilo je bacanje novčića.',
};
const STREAK_TITLES = { 2: 'MAJICA SE ZAGRIJAVA', 3: 'NEZAUSTAVLJIVA', 4: 'LEGENDA U NASTANKU', 5: 'BOG MAJICA' };
const CATEGORY_LABELS = { writing: 'Slogani', drawing: 'Crteži', wins: 'Pobjede', streak: 'Hot Streak', voting: 'Glasanje' };

// ---------- Ulazna tačka ----------

export function renderGame(state) {
  S.state = state;
  S.game = state.game;
  S.offset = state.serverTime - Date.now();
  const key = viewKey(state);
  if (key !== S.key) {
    destroyView();
    S.key = key;
    S.view = createView(state);
    $('game-body').replaceChildren(S.view.root);
  }
  S.view.update(state);
  updateHeader(state);
  fitAll($('game-body'));
  if (!S.timerStarted) { S.timerStarted = true; setInterval(tick, 200); }
}

export function resetGameView() {
  destroyView();
  S.key = null;
  S.game = null;
  S.money = null;
}

function destroyView() {
  if (S.view && S.view.destroy) S.view.destroy();
  S.view = null;
}

function viewKey(state) {
  const g = state.game;
  if (['BATTLE_INTRO', 'VOTING', 'TIE_BREAK', 'BATTLE_RESULTS'].includes(state.phase)) return `battle:${g.battle.id}`;
  if (state.phase === 'ROUND_INTRO') return `ROUND_INTRO:${g.roundNo}`;
  if (state.phase === 'ROUND_RESULTS') return `ROUND_RESULTS:${g.battle.roundNo}`;
  return state.phase;
}

function createView(state) {
  switch (state.phase) {
    case 'SLOGAN_SUBMISSION': return sloganView();
    case 'DRAWING_SUBMISSION': return drawingView();
    case 'SHIRT_GENERATION': return studioView();
    case 'ROUND_INTRO': return roundIntroView();
    case 'ROUND_RESULTS': return roundResultView();
    case 'SEMIFINALS':
    case 'FINAL': return stageView();
    case 'GAME_RESULTS': return resultsView();
    default: return battleView();
  }
}

// ---------- Zaglavlje: faza, napredak, timer, novac ----------

const STEPS = ['Slogani', 'Crtanje', 'Majice', 'Turnir'];

function phaseMeta(state) {
  const g = state.game;
  const label = g.battle ? g.battle.label : '';
  const map = {
    SLOGAN_SUBMISSION: ['SLOGAN PHASE', 1, 'Napiši što luđe slogane'],
    DRAWING_SUBMISSION: ['DRAWING PHASE', 2, 'Nacrtaj apsurdne crteže'],
    SHIRT_GENERATION: ['T-SHIRT PRESS', 3, 'Majice se štampaju'],
    ROUND_INTRO: [`ROUND ${g.roundNo} OF ${g.rounds}`, 4, 'Turnir počinje'],
    BATTLE_INTRO: ['T-SHIRT BATTLE', 4, label],
    VOTING: ['T-SHIRT BATTLE', 4, label],
    TIE_BREAK: ['TIE-BREAK', 4, label],
    BATTLE_RESULTS: ['T-SHIRT BATTLE', 4, label],
    ROUND_RESULTS: [`ROUND ${g.battle ? g.battle.roundNo : ''} RESULTS`, 4, 'Pobjednik runde ide u finale'],
    SEMIFINALS: ['SEMIFINALS', 4, 'Pobjednici rundi se sada bore'],
    FINAL: ['GRAND FINAL', 4, 'Posljednja borba'],
    GAME_RESULTS: ['GAME OVER', 4, 'Konačni rezultati'],
  };
  const [title, step, sub] = map[state.phase] || ['SHIRT HAPPENS', 4, ''];
  return { title, step, sub };
}

function updateHeader(state) {
  const meta = phaseMeta(state);
  $('gh-title').textContent = meta.title;
  $('gh-sub').textContent = meta.sub;
  $('gh-steps').replaceChildren(...STEPS.map((name, i) => h('li', { class: i + 1 < meta.step ? 'done' : i + 1 === meta.step ? 'now' : '' }, name)));
  $('gh-timer').hidden = !state.game.phaseEndsAt;

  const me = state.players.find((p) => p.id === state.you);
  const money = me ? me.money : 0;
  const el = $('gh-money-val');
  if (S.money === null) el.textContent = String(money);
  else if (money !== S.money) {
    countUp(el, S.money, money);
    if (money > S.money) {
      sfx.coin();
      const tag = h('span', { class: 'money-gain' }, `+${money - S.money}`);
      $('gh-money').append(tag);
      setTimeout(() => tag.remove(), 1600);
    }
  }
  S.money = money;
  tick();
}

function tick() {
  const g = S.game;
  if (!g || !g.phaseEndsAt) return;
  const left = Math.max(0, g.phaseEndsAt - (Date.now() + S.offset));
  const secs = Math.ceil(left / 1000);
  $('gh-time').textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  $('gh-bar').style.width = `${g.phaseMs ? Math.min(100, (left / g.phaseMs) * 100) : 0}%`;
  $('gh-timer').classList.toggle('urgent', secs <= 5);
  const active = ['SLOGAN_SUBMISSION', 'DRAWING_SUBMISSION', 'VOTING', 'TIE_BREAK'].includes(S.state.phase);
  if (active && secs <= 3 && secs > 0 && S.tickSecond !== `${g.seq}:${secs}`) { S.tickSecond = `${g.seq}:${secs}`; sfx.tick(); }
}

// ---------- Zajedničke komponente ----------

function statusRow(doneIds) {
  return h('div', { class: 'status-row' }, S.game.roster.filter((r) => !r.left).map((r) => {
    const done = doneIds.includes(r.id);
    return h('div', { class: `status-chip${done ? ' is-done' : ''}${r.connected ? '' : ' is-off'}`, title: `${r.name}${done ? ' – gotov' : ''}` },
      avatar(r.icon, 36), h('span', {}, done ? '✓' : '…'));
  }));
}

function progressBar(value, max) {
  const bar = h('i', {});
  bar.style.width = `${max ? (value / max) * 100 : 0}%`;
  return h('div', { class: 'progress' }, bar);
}
const setBar = (el, value, max) => { el.firstElementChild.style.width = `${max ? (value / max) * 100 : 0}%`; };

// ---------- Faza slogana ----------

function sloganView() {
  const input = h('textarea', { class: 'input slogan-input', rows: 3, maxLength: 100, placeholder: 'Npr. „Moj mozak radi na probnom periodu”', 'aria-label': 'Slogan' });
  const counter = h('span', { class: 'muted small' }, '0/100');
  const error = h('p', { class: 'field-error', role: 'alert' });
  const submitBtn = h('button', { class: 'btn btn-primary btn-lg', type: 'button' }, 'Pošalji slogan');
  const doneBtn = h('button', { class: 'btn btn-secondary', type: 'button' }, 'Završio sam');
  const countEl = h('strong', {}, '0');
  const bar = progressBar(0, 1);
  const chips = h('ul', { class: 'chips' });
  const waiting = h('p', { class: 'muted center', hidden: true }, 'Poslano! Čekamo ostale igrače…');
  const statusSlot = h('div', {});
  const theme = h('p', { class: 'theme' });
  let busy = false;

  const refresh = () => {
    const sl = S.game.slogan;
    if (!sl) return;
    const locked = sl.done || sl.count >= sl.max;
    input.disabled = locked;
    submitBtn.disabled = busy || locked;
    doneBtn.disabled = sl.done;
    waiting.hidden = !sl.done;
  };

  async function submit() {
    if (busy) return;
    const text = input.value.trim();
    if (!text) { error.textContent = 'Upiši slogan prije slanja.'; sfx.error(); return; }
    busy = true;
    refresh();
    error.textContent = '';
    try {
      await emit('slogan:submit', { text, reqId: newId() });
      input.value = '';
      counter.textContent = '0/100';
      sfx.submit();
    } catch (e) {
      error.textContent = e.message;
      sfx.error();
    } finally {
      busy = false;
      refresh();
      if (!input.disabled) input.focus();
    }
  }
  input.addEventListener('input', () => { counter.textContent = `${input.value.length}/100`; error.textContent = ''; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } });
  submitBtn.addEventListener('click', submit);
  doneBtn.addEventListener('click', () => emit('slogan:done').catch((e) => toast(e.message, 'error')));

  const root = h('div', { class: 'panel' },
    h('div', { class: 'card' },
      h('h2', {}, 'Napiši smiješne slogane'),
      h('p', { class: 'muted' }, 'Apsurdni, sarkastični, besmisleni — sve prolazi. Slogani se lijepe na majice, a tuđe slogane ne vidiš dok ne počnu borbe.'),
      theme),
    h('div', { class: 'card' },
      input,
      h('div', { class: 'row-between' }, counter, error),
      submitBtn,
      h('div', { class: 'row-between' }, h('span', {}, 'Poslano ', countEl), h('span', { class: 'muted small' }, 'Svaki valjan slogan: +20 INK')),
      bar, chips, waiting,
      doneBtn),
    statusSlot);

  return {
    root,
    update() {
      const sl = S.game.slogan;
      if (!sl) return;
      theme.textContent = `Inspiracija: ${sl.theme}`;
      countEl.textContent = `${sl.count}/${sl.max}`;
      setBar(bar, sl.count, sl.max);
      chips.replaceChildren(...sl.mine.map((t) => h('li', { class: 'chip' }, '✓ ', t)));
      statusSlot.replaceChildren(statusRow(sl.doneIds));
      refresh();
    },
  };
}

// ---------- Faza crtanja ----------

function drawingView() {
  const error = h('p', { class: 'field-error', role: 'alert' });
  const submitBtn = h('button', { class: 'btn btn-primary btn-lg', type: 'button' }, 'Pošalji crtež');
  const doneBtn = h('button', { class: 'btn btn-secondary', type: 'button' }, 'Završio sam');
  const countEl = h('strong', {}, '0');
  const bar = progressBar(0, 1);
  const prompt = h('p', { class: 'theme' });
  const statusSlot = h('div', {});
  const waiting = h('p', { class: 'muted center', hidden: true }, 'Čekamo ostale igrače…');
  let busy = false;
  let autoSubmitTimer = null;

  const editor = new DrawingEditor({
    onClearRequest: () => confirmModal({ title: 'Očistiti crtež?', text: 'Brisanje možeš poništiti opcijom Undo.', confirmLabel: 'Očisti' }),
    onPreview: (url) => {
      const fake = { id: 'preview', number: 0, slogan: 'TVOJ CRTEŽ', font: 'display', fabric: '#f4efe6', drawingUrl: url, wins: 0, streak: 0 };
      openModal({ title: 'Preview na majici', body: h('div', { class: 'preview-box' }, renderShirt(fake)) });
      fitAll(document.body);
    },
    onChange: () => { error.textContent = ''; },
  });

  const refresh = () => {
    const d = S.game.drawing;
    if (!d) return;
    const locked = d.done || d.count >= d.max;
    submitBtn.disabled = busy || locked;
    doneBtn.disabled = d.done;
    editor.root.classList.toggle('is-locked', locked);
    waiting.hidden = !d.done;
  };

  const submitDrawing = async (automatic = false) => {
    if (busy || !editor.hasInk()) return;
    const data = editor.exportPng();
    if (!data) {
      if (!automatic) error.textContent = 'Crtež je prevelik za slanje. Pojednostavi ga.';
      return;
    }
    busy = true;
    if (automatic) error.textContent = 'Vrijeme je isteklo — crtež se automatski šalje…';
    refresh();
    try {
      await emit('drawing:submit', { data, reqId: newId() }, 15000);
      editor.reset();
      sfx.drawSubmit();
      if (automatic) error.textContent = 'Crtež je automatski predan.';
    } catch (e) {
      error.textContent = e.message;
      sfx.error();
    } finally {
      busy = false;
      refresh();
    }
  };
  submitBtn.addEventListener('click', () => submitDrawing(false));
  // Schedule independently of incoming socket updates: state packets are not sent every second.
  const autoDelay = Math.max(0, S.game.phaseEndsAt - (Date.now() + S.offset) - 1500);
  autoSubmitTimer = setTimeout(() => {
    if (S.state && S.state.phase === 'DRAWING_SUBMISSION' && editor.hasInk() && !busy) {
      submitDrawing(true);
    }
  }, autoDelay);
  doneBtn.addEventListener('click', () => emit('drawing:done').catch((e) => toast(e.message, 'error')));

  const root = h('div', { class: 'panel panel-wide' },
    h('div', { class: 'card' },
      h('h2', {}, 'Nacrtaj što luđe crteže'),
      h('p', { class: 'muted' }, 'Crteži se kombinuju s tuđim sloganima. Možeš poslati više crteža; svaki valjan nosi +30 INK.'),
      prompt),
    editor.root,
    h('div', { class: 'card' },
      error, submitBtn,
      h('div', { class: 'row-between' }, h('span', {}, 'Poslano ', countEl), h('span', { class: 'muted small' }, 'Svaki valjan crtež: +30 INK')),
      bar, waiting, doneBtn),
    statusSlot);

  return {
    root,
    destroy: () => { if (autoSubmitTimer) clearTimeout(autoSubmitTimer); editor.destroy(); },
    update() {
      const d = S.game.drawing;
      if (!d) return;
      prompt.textContent = `Ideja za crtež: ${d.prompt}`;
      countEl.textContent = `${d.count}/${d.max}`;
      setBar(bar, d.count, d.max);
      statusSlot.replaceChildren(statusRow(d.doneIds));
      refresh();
      requestAnimationFrame(() => editor.resize());
    },
  };
}

// ---------- Studio: štampanje majica i izbor fonta ----------

function studioView() {
  const preview = h('div', { class: 'studio-preview' });
  const grid = h('div', { class: 'studio-grid studio-single' });
  const readyBtn = h('button', { class: 'btn btn-primary btn-lg', type: 'button' }, 'Spreman sam');
  const waiting = h('p', { class: 'muted center', hidden: true }, 'Čekamo ostale…');
  const statusSlot = h('div', {});
  const fontRow = h('div', { class: 'font-row' });
  const sloganLabel = h('div', { class: 'design-current slogan-current' }, 'Učitavanje slogana…');
  const drawingLabel = h('div', { class: 'design-current' }, 'Učitavanje crteža…');
  const sloganPrev = h('button', { type: 'button', class: 'cycle-btn', 'aria-label': 'Prethodni slogan' }, '‹');
  const sloganNext = h('button', { type: 'button', class: 'cycle-btn', 'aria-label': 'Sljedeći slogan' }, '›');
  const drawingPrev = h('button', { type: 'button', class: 'cycle-btn', 'aria-label': 'Prethodni crtež' }, '‹');
  const drawingNext = h('button', { type: 'button', class: 'cycle-btn', 'aria-label': 'Sljedeći crtež' }, '›');
  const sloganPicker = h('div', { class: 'design-picker' }, sloganPrev, sloganLabel, sloganNext);
  const drawingPicker = h('div', { class: 'design-picker' }, drawingPrev, drawingLabel, drawingNext);
  let currentId = null, shirtEl = null, lastOptions = '';
  let slogans = [], drawings = [], selectedSloganId = null, selectedDrawingId = null;
  let changing = false;

  const renderPickerLabels = () => {
    const slogan = slogans.find((x) => x.id === selectedSloganId);
    const drawingIndex = drawings.findIndex((x) => x.id === selectedDrawingId);
    sloganLabel.textContent = slogan ? slogan.text : 'Nema dostupnih slogana';
    drawingLabel.textContent = drawingIndex >= 0 ? `Crtež ${drawingIndex + 1} od ${drawings.length}` : 'Nema dostupnih crteža';
    [sloganPrev, sloganNext].forEach((b) => { b.disabled = slogans.length < 2 || changing; });
    [drawingPrev, drawingNext].forEach((b) => { b.disabled = drawings.length < 2 || changing; });
  };
  const syncDesign = () => {
    if (!currentId || changing || !selectedSloganId || !selectedDrawingId) return;
    emit('shirt:design', { shirtId: currentId, sloganId: selectedSloganId, drawingId: selectedDrawingId })
      .catch((e) => toast(e.message, 'error'));
  };
  const cycle = (items, selectedId, direction) => {
    if (items.length < 2) return selectedId;
    const index = Math.max(0, items.findIndex((x) => x.id === selectedId));
    return items[(index + direction + items.length) % items.length].id;
  };
  sloganPrev.addEventListener('click', () => { selectedSloganId = cycle(slogans, selectedSloganId, -1); renderPickerLabels(); syncDesign(); });
  sloganNext.addEventListener('click', () => { selectedSloganId = cycle(slogans, selectedSloganId, 1); renderPickerLabels(); syncDesign(); });
  drawingPrev.addEventListener('click', () => { selectedDrawingId = cycle(drawings, selectedDrawingId, -1); renderPickerLabels(); syncDesign(); });
  drawingNext.addEventListener('click', () => { selectedDrawingId = cycle(drawings, selectedDrawingId, 1); renderPickerLabels(); syncDesign(); });
  readyBtn.addEventListener('click', () => emit('studio:ready').catch((e) => toast(e.message, 'error')));
  sfx.print();

  const root = h('div', { class: 'panel studio-panel' },
    h('div', { class: 'card press-card' },
      h('h2', {}, 'Složi svoju majicu!'),
      h('p', { class: 'muted' }, 'Strelicama mijenjaj slogan i crtež. Na svojoj majici možeš koristiti samo sadržaj drugih igrača.')),
    h('div', { class: 'studio-editor' },
      preview,
      h('div', { class: 'studio-controls' },
        h('div', { class: 'design-control' }, h('span', { class: 'design-label' }, 'SLOGAN'), sloganPicker),
        h('div', { class: 'design-control' }, h('span', { class: 'design-label' }, 'CRTEŽ'), drawingPicker),
        h('p', { class: 'muted small' }, 'Promjene se čuvaju automatski. Font možeš mijenjati ispod majice.'),
        fontRow)),
    grid, readyBtn, waiting, statusSlot);

  return {
    root,
    update() {
      const st = S.game.studio;
      if (!st) return;
      const shirt = st.myShirtIds.map((id) => S.game.shirts[id]).find(Boolean);
      if (shirt) {
        currentId = shirt.id;
        if (!shirtEl) { shirtEl = renderShirt(shirt); preview.append(shirtEl); }
        else updateShirt(shirtEl, shirt);
        const optionKey = JSON.stringify([st.slogans, st.drawings]);
        if (optionKey !== lastOptions) {
          lastOptions = optionKey;
          slogans = st.slogans || [];
          drawings = st.drawings || [];
        }
        // Server je izvor istine; nakon promjene preuzimamo odabrani dizajn.
        changing = true;
        selectedSloganId = slogans.some((x) => x.id === shirt.sloganId) ? shirt.sloganId : (slogans[0] && slogans[0].id);
        selectedDrawingId = drawings.some((x) => x.id === shirt.drawingId) ? shirt.drawingId : (drawings[0] && drawings[0].id);
        renderPickerLabels();
        changing = false;
        renderPickerLabels();
        fontRow.replaceChildren(...st.fonts.map((f) => {
          const b = h('button', { type: 'button', class: 'font-btn', 'aria-pressed': String(f === shirt.font) }, FONT_LABELS[f]);
          b.addEventListener('click', () => emit('shirt:font', { shirtId: currentId, font: f }).catch((e) => toast(e.message, 'error')));
          return b;
        }));
      }
      readyBtn.disabled = st.ready;
      waiting.hidden = !st.ready;
      statusSlot.replaceChildren(statusRow(st.readyIds));
    },
  };
}

// ---------- Uvod u rundu, tabela, faze polufinala/finala ----------

function mysteryShirts(n) {
  return h('div', { class: 'mystery-row' }, Array.from({ length: n }, (_, i) => {
    const el = renderShirt({ id: `m${i}`, number: 0, slogan: '', font: 'display', fabric: '#3a2a66', drawingUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', wins: 0, streak: 0 }, { mini: true, hidden: true });
    el.style.animationDelay = `${i * 0.12}s`;
    return el;
  }));
}

function roundIntroView() {
  const root = h('div', { class: 'panel center-stage' },
    h('div', { class: 'big-title' }, h('small', {}, 'TURNIR'), h('h2', {}, 'RUNDA ', h('span', { id: 'ri-n' }), ' OD ', h('span', { id: 'ri-r' }))),
    h('p', { class: 'muted' }, h('span', { id: 'ri-p' }), ' majice, jedna ostaje. Pobjednik ostaje u igri dok ne izgubi.'),
    mysteryShirts(S.game.perRound));
  sfx.enter();
  return {
    root,
    update() {
      root.querySelector('#ri-n').textContent = S.game.roundNo;
      root.querySelector('#ri-r').textContent = S.game.rounds;
      root.querySelector('#ri-p').textContent = S.game.perRound;
    },
  };
}

function chipShirt(id) {
  const v = id && S.game.shirts[id];
  if (!v) return h('div', { class: 'chip-shirt' }, mysteryShirts(1).firstElementChild, h('small', {}, '?'));
  return h('div', { class: `chip-shirt${v.eliminated ? ' is-out' : ''}` }, renderShirt(v, { mini: true }), h('small', {}, `#${v.number}`));
}

export function renderBracket() {
  const g = S.game;
  const br = g && g.bracket;
  if (!br) return h('p', { class: 'muted' }, 'Turnir još nije počeo.');
  const col = (title, children, cls = '') => h('div', { class: `bracket-col ${cls}` }, h('h3', {}, title), h('div', { class: 'bracket-items' }, children));
  const cols = br.rounds.map((r) => col(`RUNDA ${r.no}`, r.shirtIds.map((id) => {
    const chip = chipShirt(id);
    if (r.winnerId === id) chip.classList.add('is-winner');
    return chip;
  }), `${r.active ? 'is-active' : ''} ${r.winnerId ? 'is-done' : ''}`));
  if (br.semis.length) {
    cols.push(col('POLUFINALA', br.semis.map((s) => h('div', { class: 'match' }, chipShirt(s.aId), h('b', {}, 'VS'), chipShirt(s.bId)))));
  }
  cols.push(col('FINALE', [h('div', { class: 'match' }, chipShirt(br.final.aId), h('b', {}, 'VS'), chipShirt(br.final.bId))]));
  const champ = chipShirt(br.championId);
  if (br.championId) champ.classList.add('is-winner');
  cols.push(col('ŠAMPION', [champ], br.championId ? 'is-done' : ''));
  return h('div', { class: 'bracket' }, cols);
}

function roundResultView() {
  const holder = h('div', { class: 'winner-spot' });
  const title = h('h2', {});
  const bracketSlot = h('div', { class: 'card' });
  const root = h('div', { class: 'panel center-stage' }, title, holder, h('p', { class: 'streak-line' }), bracketSlot);
  let shirtEl = null;
  sfx.win();
  return {
    root,
    update() {
      const r = S.game.battle.result;
      const shirt = S.game.shirts[r.next.roundWinnerId];
      title.textContent = `POBJEDNIK RUNDE ${r.next.roundNo}`;
      if (!shirtEl) { shirtEl = renderShirt(shirt); holder.append(shirtEl); } else updateShirt(shirtEl, shirt);
      root.querySelector('.streak-line').textContent = shirt.streak >= 2
        ? `HOT STREAK ×${shirt.streak} — ova majica ide dalje s istim nizom`
        : 'Majica ide dalje u turnir.';
      bracketSlot.replaceChildren(renderBracket());
    },
  };
}

function stageView() {
  const title = h('h2', {});
  const comment = h('p', { class: 'comment' });
  const finalists = h('div', { class: 'finalists' });
  const bracketSlot = h('div', { class: 'card' });
  const root = h('div', { class: 'panel center-stage' }, title, comment, finalists, bracketSlot);
  sfx.enter();
  return {
    root,
    update(state) {
      const isFinal = state.phase === 'FINAL';
      title.textContent = isFinal ? 'VELIKO FINALE' : 'POLUFINALA';
      comment.textContent = state.game.introComment || (isFinal ? '' : 'POBJEDNICI RUNDI SE SUSREĆU. IZ SJENKE DOLAZE LEGENDE.');
      const br = state.game.bracket;
      finalists.replaceChildren();
      if (isFinal) {
        for (const id of [br.final.aId, br.final.bId]) {
          const v = state.game.shirts[id];
          if (v) finalists.append(h('div', { class: 'finalist' }, renderShirt(v), h('p', { class: 'small muted' }, `${v.wins} ${plural(v.wins, 'pobjeda', 'pobjede', 'pobjeda')} • niz ×${v.streak}`)));
        }
      }
      bracketSlot.replaceChildren(renderBracket());
    },
  };
}

// ---------- Borba majica i glasanje ----------

function battleView() {
  const els = {};
  for (const side of ['a', 'b']) {
    els[side] = {
      shirt: null,
      holder: h('div', { class: 'shirt-holder' }),
      caption: h('p', { class: 'fighter-slogan' }),
      credits: h('p', { class: 'fighter-credits small muted', hidden: true }),
      tally: h('div', { class: 'fighter-tally', hidden: true }),
      crown: h('div', { class: 'crown', hidden: true }, 'POBJEDNIK'),
      voteBtn: h('button', { class: 'btn btn-primary vote-btn', type: 'button' }, 'Glasaj'),
      meta: h('p', { class: 'fighter-meta small' }),
    };
    els[side].fighter = h('div', { class: `fighter fighter-${side}` },
      els[side].crown, els[side].holder, els[side].meta, els[side].caption, els[side].credits, els[side].tally, els[side].voteBtn);
  }
  const banner = h('div', { class: 'battle-banner', hidden: true });
  const status = h('p', { class: 'battle-status', role: 'status' });
  const resultBox = h('div', { class: 'card result-box', hidden: true });
  const root = h('div', { class: 'battle' },
    banner,
    h('div', { class: 'arena' }, els.a.fighter, h('div', { class: 'vs' }, 'VS'), els.b.fighter),
    status, resultBox);
  let busy = false;
  let playedIntro = false;
  let playedResult = false;

  for (const side of ['a', 'b']) {
    els[side].voteBtn.addEventListener('click', async () => {
      const b = S.game.battle;
      if (busy || !b || b.myVote || !b.eligible) return;
      busy = true;
      els[side].voteBtn.disabled = true;
      try {
        await emit('battle:vote', { battleId: b.id, shirtId: side === 'a' ? b.aId : b.bId });
        sfx.vote();
      } catch (e) {
        toast(e.message, 'error');
        sfx.error();
      } finally {
        busy = false;
      }
    });
  }

  return {
    root,
    update(state) {
      const g = state.game;
      const b = g.battle;
      const phase = state.phase;
      const voting = phase === 'VOTING' || phase === 'TIE_BREAK';
      const results = phase === 'BATTLE_RESULTS' && b.result;
      root.dataset.phase = phase;
      if (phase === 'BATTLE_INTRO' && !playedIntro) { playedIntro = true; sfx.enter(); }

      for (const side of ['a', 'b']) {
        const id = side === 'a' ? b.aId : b.bId;
        const shirt = g.shirts[id];
        const e = els[side];
        if (!e.shirt) { e.shirt = renderShirt(shirt); e.holder.append(e.shirt); } else updateShirt(e.shirt, shirt);
        e.caption.textContent = shirt.slogan;
        e.meta.textContent = shirt.wins > 0
          ? `Majica #${shirt.number} • ${shirt.wins} ${plural(shirt.wins, 'pobjeda', 'pobjede', 'pobjeda')}${shirt.streak >= 1 && !results ? ' • branilac titule' : ''}`
          : `Majica #${shirt.number} • nova u borbi`;

        // Vote dugme
        e.voteBtn.hidden = !voting;
        const mine = b.myVote === id;
        e.voteBtn.disabled = busy || !b.eligible || !!b.myVote;
        e.voteBtn.classList.toggle('is-voted', mine);
        e.voteBtn.textContent = mine ? 'Glas zabilježen ✓' : !b.eligible ? (b.ownerSide === side ? 'Tvoja majica' : 'Ne glasaš') : b.myVote ? 'Glasano' : 'Glasaj za ovu';

        // Rezultati
        e.fighter.classList.toggle('is-winner', !!results && b.result.winnerId === id);
        e.fighter.classList.toggle('is-loser', !!results && b.result.loserId === id);
        e.crown.hidden = !(results && b.result.winnerId === id);
        e.credits.hidden = !results;
        if (results) {
          e.credits.textContent = `Vlasnik: ${nameOf(shirt.ownerId)} • Slogan: ${nameOf(shirt.sloganAuthorId)} • Crtež: ${nameOf(shirt.drawingAuthorId)}`;
          e.tally.hidden = false;
          const n = side === 'a' ? b.result.tally.a : b.result.tally.b;
          e.tally.textContent = `${n} ${plural(n, 'glas', 'glasa', 'glasova')}`;
        } else e.tally.hidden = true;
      }

      // Banner i statusna linija
      banner.hidden = !(phase === 'TIE_BREAK' || phase === 'BATTLE_INTRO');
      banner.textContent = phase === 'TIE_BREAK'
        ? `IZJEDNAČENO${b.firstTally ? ` ${b.firstTally.a}:${b.firstTally.b}` : ''}! KRATKO PONOVNO GLASANJE`
        : b.kind === 'FINAL' ? 'VELIKO FINALE' : 'MAJICE ULAZE U BORBU';
      if (voting) {
        status.textContent = b.eligible
          ? (b.myVote ? `Glas zabilježen. Glasalo ${b.votedCount}/${b.voterCount}.` : `Izaberi bolju majicu! (glasalo ${b.votedCount}/${b.voterCount})`)
          : (b.ownerSide ? `Tvoja majica se bori — ti ne glasaš. Navijaj! (glasalo ${b.votedCount}/${b.voterCount})` : `Ne glasaš u ovoj borbi. (glasalo ${b.votedCount}/${b.voterCount})`);
      } else if (!results) status.textContent = 'Glasanje počinje za koji trenutak…';
      else status.textContent = '';

      resultBox.hidden = !results;
      if (results) {
        const r = b.result;
        resultBox.replaceChildren(...[
          r.winnerStreak >= 2 && h('div', { class: `streak-banner streak-${Math.min(r.winnerStreak, 5)}` },
            `HOT STREAK ×${r.winnerStreak}`, h('small', {}, STREAK_TITLES[Math.min(r.winnerStreak, 5)])),
          r.endedStreak >= 2 && h('p', { class: 'muted' }, `Niz od ${r.endedStreak} pobjeda je prekinut.`),
          h('p', { class: 'reason' }, (r.noVotes ? 'Niko nije glasao. ' : '') + REASONS[r.reason]),
          h('p', { class: 'comment' }, r.comment),
          h('ul', { class: 'awards' }, r.awards.map((a) => h('li', {}, h('b', {}, `+${a.amount} INK`), ` ${nameOf(a.playerId)} — ${a.reason}`))),
        ].filter(Boolean));
        if (!playedResult) {
          playedResult = true;
          if (r.winnerStreak >= 2) sfx.streak(); else sfx.win();
          if (b.kind === 'FINAL') confetti(2500);
          const votes = r.tally.a + r.tally.b;
          crowdReaction(Math.min(16, 4 + votes * 3 + r.winnerStreak * 2), r.winnerStreak >= 3 ? ['🔥', '🤯', '👏'] : r.reason === 'COIN' ? ['😮', '🤔', '😂'] : undefined);
        }
      }
    },
  };
}

// ---------- Završni ekran ----------

function resultsView() {
  const root = h('div', { class: 'panel panel-wide results' });
  let built = false;
  return {
    root,
    update(state) {
      if (built) { refreshButtons(); return; }
      built = true;
      const g = state.game;
      const sum = g.summary;
      const champ = g.shirts[sum.championId];
      const prize = champ.earned;

      const awards = [];
      if (sum.awards.sloganAuthor) awards.push(['Najkreativniji autor slogana', nameOf(sum.awards.sloganAuthor.playerId), `${sum.awards.sloganAuthor.votes} glasova za njegove slogane`]);
      if (sum.awards.drawer) awards.push(['Najaktivniji crtač', nameOf(sum.awards.drawer.playerId), `${sum.awards.drawer.count} poslanih crteža`]);
      if (sum.awards.streakShirt) awards.push(['Majica s najdužim nizom', `Majica #${g.shirts[sum.awards.streakShirt.shirtId].number}`, `${sum.awards.streakShirt.best} pobjeda zaredom`]);

      const leaderboard = sum.leaderboard.map((row, i) => {
        const r = g.roster.find((x) => x.id === row.id);
        return h('li', { class: `lb-row${i === 0 ? ' is-first' : ''}` },
          h('span', { class: 'lb-rank' }, i + 1), avatar(r.icon, 44),
          h('div', { class: 'lb-main' }, h('strong', {}, r.name),
            h('small', { class: 'muted' }, Object.entries(CATEGORY_LABELS).map(([k, label]) => `${label} ${row.breakdown[k]}`).join(' • '))),
          h('span', { class: 'lb-total' }, `${row.total} INK`));
      });

      const history = sum.history.map((e) => {
        const a = g.shirts[e.aId];
        const b = g.shirts[e.bId];
        const row = (v, win, n) => h('div', { class: `hist-side${win ? ' is-win' : ''}` }, h('span', { class: 'hist-slogan' }, `#${v.number} ${v.slogan}`), h('b', {}, n));
        return h('li', { class: 'hist-row' }, h('div', { class: 'small muted' }, `${e.label}${e.streak >= 2 ? ` • ×${e.streak}` : ''}`),
          row(a, e.winnerId === a.id, e.tally.a), row(b, e.winnerId === b.id, e.tally.b));
      });

      const playAgain = h('button', { class: 'btn btn-primary btn-lg', id: 'btn-again', type: 'button' }, 'PLAY AGAIN');
      playAgain.addEventListener('click', () => emit('game:lobby').catch((e) => toast(e.message, 'error')));
      const wait = h('p', { class: 'muted center', id: 'again-wait' }, 'Čekamo da host pokrene novu igru…');

      root.replaceChildren(
        h('div', { class: 'champion' },
          h('small', {}, 'ŠAMPION TURNIRA'),
          renderShirt(champ),
          h('p', { class: 'comment' }, g.introComment || ''),
          h('ul', { class: 'champ-facts' },
            h('li', {}, 'Vlasnik: ', h('b', {}, nameOf(champ.ownerId))),
            h('li', {}, 'Slogan: ', h('b', {}, nameOf(champ.sloganAuthorId))),
            h('li', {}, 'Crtež: ', h('b', {}, nameOf(champ.drawingAuthorId))),
            h('li', {}, 'Pobjede: ', h('b', {}, champ.wins)),
            h('li', {}, 'Najduži Hot Streak: ', h('b', {}, `×${champ.bestStreak}`)),
            h('li', {}, 'Zarada vlasnika s ove majice: ', h('b', {}, `${prize} INK`)))),
        h('div', { class: 'card' }, h('h2', {}, 'Konačna tabela'), h('ol', { class: 'leaderboard' }, leaderboard)),
        ...(awards.length ? [h('div', { class: 'award-grid' }, awards.map(([t, who, why]) => h('div', { class: 'card award' }, h('small', { class: 'muted' }, t), h('strong', {}, who), h('small', {}, why))))] : []),
        h('div', { class: 'card' }, h('h2', {}, 'Put do finala'), h('ol', { class: 'history' }, history)),
        h('div', { class: 'card' }, h('h2', {}, 'Turnirska tabela'), renderBracket()),
        h('div', { class: 'stack' }, playAgain, wait, h('button', { class: 'btn btn-ghost', id: 'btn-leave-results', type: 'button' }, 'Napusti sobu')));
      sfx.finale();
      confetti();
      refreshButtons();

      function refreshButtons() {
        const me = S.state.players.find((p) => p.id === S.state.you);
        const isHost = !!me && me.isHost;
        const again = root.querySelector('#btn-again');
        if (again) again.hidden = !isHost;
        const w = root.querySelector('#again-wait');
        if (w) w.hidden = isHost;
      }
    },
  };
}

// ---------- Modali: turnirska tabela i rezultati ----------

export function showBracketModal() {
  if (!S.game) return;
  openModal({ title: 'Turnirska tabela', body: h('div', { class: 'bracket-modal' }, renderBracket()), wide: true });
  fitAll(document.body);
}

export function showScoresModal() {
  if (!S.game) return;
  const g = S.game;
  const rows = [...g.scores].sort((a, b) => b.total - a.total).map((s) => {
    const r = g.roster.find((x) => x.id === s.id);
    return h('li', { class: `lb-row${r.connected ? '' : ' is-off'}` }, avatar(r.icon, 40),
      h('div', { class: 'lb-main' }, h('strong', {}, r.name), h('small', { class: 'muted' }, r.left ? 'napustio' : r.connected ? '' : 'nije povezan')),
      h('span', { class: 'lb-total' }, `${s.total} INK`));
  });
  const me = S.state.players.find((p) => p.id === S.state.you);
  const body = h('div', {}, h('ol', { class: 'leaderboard' }, rows));
  if (me && me.isHost && S.state.phase !== 'GAME_RESULTS') {
    body.append(h('button', {
      class: 'btn btn-secondary', type: 'button',
      onclick: async () => {
        const ok = await confirmModal({ title: 'Prekinuti igru?', text: 'Svi se vraćaju u lobby, a napredak turnira se briše.', confirmLabel: 'Prekini' });
        if (ok) emit('game:abort').catch((e) => toast(e.message, 'error'));
      },
    }, 'Prekini igru (host)'));
  }
  openModal({ title: 'Novac igrača', body });
}
