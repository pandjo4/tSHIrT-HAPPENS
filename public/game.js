'use strict';
/* Game: svi ekrani (home, lobby, countdown, crtanje, pogađanje, reveal, final). Klijent samo prikazuje stanje sa servera. */
const Game = (() => {
  const { $, esc, emoji, icon } = UI;
  const root = () => document.getElementById('app');
  const now = () => Date.now() + App.offset;
  const me = (s) => s.players.find((p) => p.id === s.you);
  const isHost = (s) => s.hostId === s.you;
  const fmt = (ms) => { const t = Math.ceil(Math.max(0, ms) / 1000); return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); };
  const TIMES = [60, 120, 300];
  let key = '', board = null, local = {};

  function set(html, cls) { root().className = 'screen ' + (cls || ''); root().innerHTML = html; root().scrollTop = 0; if (typeof Music !== 'undefined') Music.mount(); }
  function cleanup() { if (board) { board.destroy(); board = null; } local = {}; $('#bigcount').textContent = ''; }

  /* ---------- helpers ---------- */
  const MARK = `<svg class="mark" viewBox="0 0 48 48" aria-hidden="true"><circle cx="18" cy="24" r="14" class="m1"/><circle cx="30" cy="24" r="14" class="m2"/><path class="m3" d="M24 11.35A14 14 0 0 1 24 36.65 14 14 0 0 1 24 11.35Z"/></svg>`;
  const logo = (cls = '') => `<div class="logo ${cls}" role="img" aria-label="Draw Ratio">${MARK}<span class="wm"><span class="l1">DRAW</span><span class="l2">RATIO</span></span></div>`;
  function imgCard(id, label, cls = '') {
    const src = App.images.get(id) || '';
    return `<div class="imgcard ${cls}">
      <img data-act="zoom" data-id="${esc(id)}" data-name="${esc(label)}" data-img="${esc(id)}" ${src ? `src="${esc(src)}"` : ''} alt="Crtež: ${esc(label)}">
      <button class="savebtn" data-act="save" data-id="${esc(id)}" data-name="${esc(label)}" title="Spremi sliku" aria-label="Spremi sliku">${icon('download')}</button>
    </div>`;
  }
  function chips(s, doneIds) {
    return `<ul class="chips">${s.players.map((p) => {
      const ok = doneIds ? doneIds.includes(p.id) : p.submitted;
      return `<li class="chip ${ok ? 'ok' : ''} ${p.connected ? '' : 'off'}">${ok ? icon('check') : '<i></i>'}${esc(p.name)}${p.id === s.you ? ' <em class="you">ti</em>' : ''}${p.connected ? '' : `<span class="warn" title="Veza prekinuta">${icon('alert')}</span>`}</li>`;
    }).join('')}</ul>`;
  }
  function leaderboard(s, deltas = {}) {
    const list = s.players.slice().sort((a, b) => b.score - a.score);
    return `<ol class="lb">${list.map((p, i) => `<li class="${p.id === s.you ? 'me' : ''}" style="--i:${i}">
      <span class="rk"><b class="rank r${i + 1}">${i + 1}</b></span><span class="nm">${esc(p.name)}</span>
      ${deltas[p.id] ? `<span class="dl">+${deltas[p.id]}</span>` : ''}<b class="sc">${p.score}</b></li>`).join('')}</ol>`;
  }
  const timerHtml = () => `<div class="timer" id="timer"><div class="tt">${icon('clock')}<span id="timerTxt">--:--</span></div><div class="tbar"><i id="tbar"></i></div></div>`;
  /* fusion prikaz: dominantni + sekundarni pojam + omjer kao jedna podijeljena traka (dominantno = topla, sekundarno = hladna) */
  const fusion = (words, domIdx, cls = '') => `<div class="fusion ${cls}"><div class="flab">${words.map((w, i) => `<div class="fw ${i === domIdx ? 'dom' : 'sub'}" style="--g:${w.pct}">
      <span class="fw-n"><span class="em">${emoji(w.category)}</span><span class="w">${esc(w.word)}</span></span>
      <b class="pc">${w.pct}<small>%</small></b>${i === domIdx ? '<em class="tagdom">dominantno</em>' : ''}</div>`).join('')}</div>
    <div class="fbar" aria-hidden="true">${words.map((w, i) => `<i class="${i === domIdx ? 'dom' : 'sub'}" style="--g:${w.pct}"></i>`).join('')}</div></div>`;
  const steps = (n) => `<ol class="steps"><li class="${n === 1 ? 'on' : 'done'}"><span>${n > 1 ? icon('check') : '1'}</span>Pojam</li><li class="${n === 2 ? 'on' : ''}"><span>2</span>Postotak</li></ol>`;

  /* ---------- HOME ---------- */
  function home(msg) {
    cleanup(); key = 'home';
    const code = (new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 5);
    set(`<div class="home">
      <header class="hero">${logo()}
        <p class="tag">Dva pojma spoji u jedan crtež. Ostali pogođaju šta dominira i koliko.</p>
        <div class="demo" aria-hidden="true"><span class="d1">KUĆA <b>83</b></span><span class="dbar"><i></i></span><span class="d2"><b>17</b> AUTO</span></div>
      </header>
      <div class="panel entry">
        <div class="field"><label for="nick">Tvoj nadimak</label>
          <input id="nick" maxlength="16" autocomplete="off" placeholder="npr. Elmica" value="${esc(localStorage.getItem('dr_nick') || '')}"></div>
        <button class="btn big" data-act="create">${icon('plus')}Napravi room</button>
        <div class="or"><span>ili uđi u room</span></div>
        <div class="joinrow"><input id="code" maxlength="5" autocapitalize="characters" autocomplete="off" placeholder="KOD" aria-label="Kod rooma" value="${esc(code)}"><button class="btn secondary big" data-act="join">${icon('arrow')}Uđi</button></div>
        <p class="err" id="homeErr" role="alert">${esc(msg || '')}</p>
      </div>
      <details class="how"><summary>${icon('info')}Kako se igra?</summary>
        <p>Svi crtaju istovremeno. Svako dobije dvije imenice koje mora spojiti u jednu sliku. Svi imaju određeni omjer (npr. KUĆA 83% / AUTO 17%). Ostali vide samo crtež. Prvo moraju pogoditi koja riječ dominira, a zatim koliko (60–90%). Tačna riječ i bliži postotak donose bodove.</p>
      </details></div>`, 'center');
  }

  /* ---------- LOBBY ---------- */
  function lobby(s) {
    const host = isHost(s), st = s.settings, ready = s.players.filter((p) => p.connected).length >= 2;
    let slots = '';
    for (let i = 0; i < st.maxPlayers; i++) {
      const p = s.players[i];
      slots += p ? `<li class="slot ${p.connected ? '' : 'off'}"><span class="av">${esc(Array.from(p.name.trim())[0] || '?')}</span>
          <span class="pn"><b>${esc(p.name)}</b>${p.id === s.hostId ? `<span class="badge host">${icon('crown')}HOST</span>` : ''}${p.id === s.you ? '<span class="badge you">ti</span>' : ''}</span>
          <span class="st ${p.connected ? 'on' : 'off'}"><i></i>${p.connected ? 'online' : 'offline'}</span></li>`
        : `<li class="slot empty"><span class="av"></span><span class="pn"><b>Čekanje</b><span class="wdots"><i></i><i></i><i></i></span></span></li>`;
    }
    const seg = (act, vals, cur, lab) => `<div class="seg">${vals.map((v) => `<button class="${v === cur ? 'on' : ''}" ${host ? `data-act="${act}" data-v="${v}"` : 'disabled'}>${lab(v)}</button>`).join('')}</div>`;
    set(`<div class="lobby">
      ${logo('sm')}
      <section class="panel roomcode"><div class="rc-l"><span class="eyebrow">Kod rooma</span>
        <b id="rc" aria-label="${esc(s.code)}">${Array.from(s.code).map((c) => `<i>${esc(c)}</i>`).join('')}</b></div>
        <button class="btn secondary" data-act="copy" title="Kopiraj link za pozivnicu">${icon('copy')}Kopiraj link</button></section>
      <section class="panel"><div class="sec-h"><h3>Igrači</h3><span class="count">${s.players.length}/${st.maxPlayers}</span></div><ul class="slots">${slots}</ul></section>
      <section class="panel settings"><div class="sec-h"><h3>Postavke</h3>${host ? '' : '<small class="muted">mijenja host</small>'}</div>
        <div class="row"><span>Max igrača</span>${seg('setMax', [2, 3, 4, 5], st.maxPlayers, (v) => v)}</div>
        <div class="row"><span>Vrijeme crtanja</span>${seg('setTime', TIMES, st.drawTime, (v) => v / 60 + ' min')}</div>
        <div class="row"><span>Broj rundi</span><div class="stepper">
          <button aria-label="Manje rundi" ${host ? 'data-act="rounds" data-v="-1"' : 'disabled'}>${icon('minus')}</button><b>${st.rounds}</b><button aria-label="Više rundi" ${host ? 'data-act="rounds" data-v="1"' : 'disabled'}>${icon('plus')}</button></div></div>
      </section>
      <div class="actions">
        ${host ? `<button class="btn big" data-act="start" ${ready ? '' : 'disabled'}>${ready ? `${icon('play')}Pokreni igru` : 'Čekamo još igrača (min 2)'}</button>`
          : '<p class="waiting"><span class="wdots"><i></i><i></i><i></i></span>Čekamo da host pokrene igru…</p>'}
        <button class="btn ghost danger" data-act="leave">${icon('leave')}Izađi</button>
      </div></div>`);
  }

  /* ---------- COUNTDOWN ---------- */
  function countdown(s) {
    set(`<div class="cd"><span class="pill">Runda ${s.round} / ${s.totalRounds}</span><div id="cdnum" class="cdnum">3</div>
      <p class="muted">Spremi se – zadatak vidiš čim krene crtanje</p></div>`, 'center');
  }

  /* ---------- DRAWING ---------- */
  function drawing(s) {
    const t = s.task;
    const swatches = ['#111827', '#ffffff', '#6b7280', '#ef4444', '#f97316', '#facc15', '#22c55e', '#14b8a6', '#3b82f6', '#6366f1', '#a855f7', '#ec4899', '#92400e', '#fcd9b6']
      .map((c, i) => `<button class="sw ${i === 0 ? 'on' : ''}" data-color="${c}" style="background:${c}" aria-label="Boja ${c}"></button>`).join('');
    const tool = (id, name, ic, on) => `<button class="tb ${on ? 'on' : ''}" data-tool="${id}" title="${name}" aria-label="${name}">${icon(ic)}<small>${name}</small></button>`;
    set(`<div class="draw">
      <header class="dtop">
        <div class="task" role="group" aria-label="Zadatak">${fusion(t.words, t.domIdx)}</div>
        <div class="dmeta"><span class="rnd"><small>Runda</small>${s.round}/${s.totalRounds}</span>${timerHtml()}<span class="mslot" data-music-slot></span></div>
        <div class="dact"><small id="doneCount"></small><button class="btn success done" data-act="done" aria-label="Gotovo">${icon('check')}<span>Gotovo</span></button></div>
      </header>
      <div class="canvas-wrap" id="cwrap"></div>
      <aside class="toolbar" aria-label="Alati za crtanje">
        <div class="tb-top">
          <div class="tb-group g-tools"><span class="tb-label">Alati</span><div class="tb-row tools">
            ${tool('brush', 'Kist', 'brush', true)}${tool('pencil', 'Olovka', 'pencil')}${tool('marker', 'Marker', 'marker')}${tool('eraser', 'Gumica', 'eraser')}${tool('fill', 'Kantica', 'fill')}
          </div></div>
          <div class="tb-group g-hist"><span class="tb-label">Radnje</span><div class="tb-row hist">
            <button class="tb" id="undo" disabled title="Poništi (Ctrl+Z)" aria-label="Poništi">${icon('undo')}<small>Nazad</small></button>
            <button class="tb" id="redo" disabled title="Vrati (Ctrl+Y)" aria-label="Vrati">${icon('redo')}<small>Naprijed</small></button>
            <button class="tb tb-clear" id="clr" title="Očisti platno" aria-label="Očisti">${icon('trash')}<small>Očisti</small></button>
          </div></div>
        </div>
        <div class="tb-group g-color"><span class="tb-label">Boja</span><div class="tb-row colors"><label class="sw custom" title="Vlastita boja"><input type="color" id="cpick" value="#111827" aria-label="Vlastita boja"></label>${swatches}</div></div>
        <div class="tb-group g-size"><span class="tb-label">Debljina</span><div class="tb-row sizes">
          <button class="pre" data-size="3" aria-label="Tanko"><i style="--d:4px"></i></button><button class="pre on" data-size="8" aria-label="Srednje"><i style="--d:8px"></i></button>
          <button class="pre" data-size="18" aria-label="Debelo"><i style="--d:14px"></i></button><button class="pre" data-size="36" aria-label="Vrlo debelo"><i style="--d:22px"></i></button>
          <input type="range" id="size" min="1" max="60" value="8" aria-label="Debljina linije"><b id="sizeV">8</b>
        </div></div>
      </aside></div>`, 'drawing');

    board = new DrawingBoard($('#cwrap'));
    const b = board, R = root();
    b.onHistory = (u, r) => { $('#undo').disabled = !u; $('#redo').disabled = !r; };
    R.querySelectorAll('[data-tool]').forEach((el) => el.addEventListener('click', () => {
      b.setTool(el.dataset.tool); R.querySelectorAll('[data-tool]').forEach((x) => x.classList.toggle('on', x === el));
    }));
    const pickColor = (c) => {
      b.setColor(c); R.querySelectorAll('.sw[data-color]').forEach((x) => x.classList.toggle('on', x.dataset.color === c));
      R.querySelectorAll('[data-tool]').forEach((x) => x.classList.toggle('on', x.dataset.tool === b.tool));
    };
    R.querySelectorAll('.sw[data-color]').forEach((el) => el.addEventListener('click', () => pickColor(el.dataset.color)));
    $('#cpick').addEventListener('input', (e) => pickColor(e.target.value));
    const setSize = (v) => { b.setSize(v); $('#size').value = v; $('#sizeV').textContent = v; R.querySelectorAll('.pre').forEach((x) => x.classList.toggle('on', +x.dataset.size === +v)); };
    R.querySelectorAll('.pre').forEach((el) => el.addEventListener('click', () => setSize(el.dataset.size)));
    $('#size').addEventListener('input', (e) => setSize(e.target.value));
    $('#undo').addEventListener('click', () => b.undo());
    $('#redo').addEventListener('click', () => b.redo());
    $('#clr').addEventListener('click', () => b.clear());
  }
  function submitDrawing() {
    if (local.sent || !board) return;
    local.sent = true; board.lock();
    local.myImg = board.exportData();
    App.images.set('own-' + App.state.round, local.myImg);
    App.send({ type: 'submit', image: local.myImg });
  }
  function waitScreen(s) {
    const id = 'own-' + s.round, src = App.images.get(id);
    set(`<div class="wait"><span class="badge-ic">${icon('check')}</span><h2>Crtež poslan</h2><p class="muted">Čekamo ostale igrače…</p>${timerHtml()}
      <div id="chipbox">${chips(s)}</div>
      ${src ? imgCard(id, 'Moj crtež', 'mine') : ''}</div>`, 'center');
  }

  /* ---------- GUESSING ---------- */
  function guessHeader(s) {
    return `<header class="ghead"><div class="gmeta"><b>Crtež ${s.drawing.index} / ${s.drawing.total}</b><span class="muted"> · crtao/la ${esc(s.drawing.authorName)}</span></div><span class="mslot" data-music-slot></span>${timerHtml()}</header>`;
  }
  function guessing(s) {
    const g = s.guess, id = s.drawing.id;
    if (!g) { set(`<div class="wait"><h2>Čekamo…</h2></div>`, 'center'); return; }
    if (g.author) {
      set(`<div class="guess">${guessHeader(s)}<div class="gstage"><div class="gimg">${imgCard(id, 'Moj crtež', 'big')}</div>
        <div class="gpanel"><p class="note">${icon('brush')}<span><b>Ovo je tvoj crtež</b> – ostali pogađaju.</span></p><div id="chipbox">${chips(s, s.answered)}</div></div></div></div>`);
      return;
    }
    if (g.stage === 'word') {
      set(`<div class="guess">${guessHeader(s)}<div class="gstage"><div class="gimg">${imgCard(id, 'Crtež ' + s.drawing.index, 'big')}</div>
        <div class="gpanel">${steps(1)}
        <h3 class="q">Koji pojam dominira?</h3><p class="qh">Odaberi riječ koja zauzima veći dio crteža.</p>
        <div class="opts">${g.options.map((o, i) => `<button class="opt" data-act="word" data-i="${i}"><span class="em">${emoji(o.category)}</span><span class="ot">${esc(o.text)}</span></button>`).join('')}</div>
        <div id="chipbox">${chips(s, s.answered)}</div></div></div></div>`);
    } else if (g.stage === 'ratio') {
      local.val = 75;
      set(`<div class="guess ratio">${guessHeader(s)}<div class="gstage"><div class="gimg">${imgCard(id, 'Crtež ' + s.drawing.index, 'med')}</div>
        <div class="gpanel">${steps(2)}
        <p class="qh">Tvoj izbor: <b class="pick">${esc(g.chosen)}</b> – koliko dominira?</p>
        <div class="bignum"><span id="rv">75</span><em>%</em></div>
        <div class="rwrap">
          <button class="rb" id="rminus" aria-label="Manje">${icon('minus')}</button>
          <div class="rs"><input type="range" id="rs" min="60" max="90" step="1" value="75" aria-label="Postotak">
            <div class="ticks">${Array.from({ length: 31 }, (_, i) => `<i class="${i % 5 === 0 ? 'lg' : ''}"></i>`).join('')}</div>
            <div class="tl"><span>60</span><span>70</span><span>80</span><span>90</span></div></div>
          <button class="rb" id="rplus" aria-label="Više">${icon('plus')}</button>
        </div>
        <div class="split"><div class="sbar" aria-hidden="true"><div class="a" id="sa"></div><div class="b" id="sb"></div></div><div class="slab"><span class="la" id="sla">${esc(g.chosen)} 75%</span><span class="lb" id="slb">${esc(g.other)} 25%</span></div></div>
        <button class="btn big" data-act="ratio">${icon('check')}Potvrdi odgovor</button>
        <div id="chipbox">${chips(s, s.answered)}</div></div></div></div>`);
      bindRatio(g);
    } else {
      set(`<div class="guess">${guessHeader(s)}<div class="gstage"><div class="gimg">${imgCard(id, 'Crtež ' + s.drawing.index, 'med')}</div>
        <div class="gpanel"><div class="lockedmsg"><span class="badge-ic">${icon('lock')}</span><h3>Odgovor zaključan</h3><p class="muted">Čekamo ostale…</p></div><div id="chipbox">${chips(s, s.answered)}</div></div></div></div>`);
    }
  }
  function bindRatio(g) {
    const rs = $('#rs');
    const setV = (v) => {
      v = Math.max(60, Math.min(90, Math.round(v))); local.val = v; rs.value = v;
      $('#rv').textContent = v; rs.style.setProperty('--p', ((v - 60) / 30 * 100) + '%'); $('#sa').style.width = v + '%'; $('#sb').style.width = (100 - v) + '%';
      $('#sla').textContent = `${g.chosen} ${v}%`; $('#slb').textContent = `${g.other} ${100 - v}%`;
    };
    setV(75);
    rs.addEventListener('input', () => setV(+rs.value));
    for (const [id, dir] of [['#rminus', -1], ['#rplus', 1]]) {      // držanje dugmeta ubrzava promjenu
      const el = $(id); let t1, t2;
      const stop = () => { clearTimeout(t1); clearInterval(t2); };
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); setV(local.val + dir); t1 = setTimeout(() => { t2 = setInterval(() => setV(local.val + dir), 70); }, 350); });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(ev, stop);
    }
  }

  /* ---------- REVEAL ---------- */
  function reveal(s) {
    const r = s.reveal, id = r.id;
    const deltas = {}; r.results.forEach((x) => { deltas[x.id] = x.total; }); if (r.drawerBonus) deltas[r.authorId] = (deltas[r.authorId] || 0) + r.drawerBonus;
    const dom = r.words[r.domIdx];
    const detail = (x) => !x.answered ? '<span>nije odgovorio/la</span>'
      : `<span>Dominantno: ${esc(x.chosen)} ${x.wordCorrect ? '✓' : '✗'}</span>${x.ratio !== null ? `<span>Postotak: ${x.ratio}%${x.wordCorrect ? (x.diff === 0 ? ' ✓ tačno!' : ` (razlika ${x.diff})`) : ''}</span>` : ''}`;
    const ptsHtml = (x, cls = '') => `<div class="pts ${cls}">+${x.total}<small>${x.wordPts ? `riječ ${x.wordPts}` : ''}${x.ratioPts ? ` + omjer ${x.ratioPts}` : ''}</small></div>`;
    const mine = r.results.find((x) => x.id === s.you);
    const others = r.results.filter((x) => x !== mine);
    const rows = others.map((x, i) => `<li class="res ${x.wordCorrect ? 'ok' : 'bad'}" style="--i:${i}">
      <span class="rmark">${icon(x.wordCorrect ? 'check' : (x.answered ? 'x' : 'minus'))}</span>
      <div class="who"><b>${esc(x.name)}</b>${detail(x)}</div>${ptsHtml(x)}</li>`).join('');
    const pos = (v) => Math.max(0, Math.min(100, (v - 60) / 30 * 100));
    const scale = mine && mine.wordCorrect && mine.ratio !== null ? `<div class="scale"><div class="track"><i class="tm" style="left:${pos(dom.pct)}%"></i><i class="gm" style="left:${pos(mine.ratio)}%"></i></div>
        <div class="sl"><span>60</span><span>70</span><span>80</span><span>90</span></div>
        <div class="legend"><span class="lg-g">Tvoj odgovor ${mine.ratio}%</span><span class="lg-t">Tačno ${dom.pct}%</span></div></div>` : '';
    const hero = mine ? `<section class="mine ${mine.wordCorrect ? 'ok' : 'bad'}" aria-label="Tvoj rezultat">
        <div class="mine-h"><span class="verdict">${icon(mine.wordCorrect ? 'check' : (mine.answered ? 'x' : 'minus'))}${mine.wordCorrect ? 'Riječ pogođena' : (mine.answered ? 'Riječ promašena' : 'Bez odgovora')}</span>${ptsHtml(mine, 'big')}</div>
        <div class="who">${detail(mine)}</div>${scale}</section>` : '';
    set(`<div class="reveal">
      <header class="ghead"><div class="gmeta"><b>Rezultat crteža ${s.drawing.index} / ${s.drawing.total}</b><span class="muted"> · ${esc(r.authorName)}</span></div><span class="mslot" data-music-slot></span>
        <div class="rtime"><i id="revbar"></i></div></header>
      <div class="rgrid"><div class="rcol">${imgCard(id, 'Crtež - ' + r.authorName, 'med')}
        <div class="truth"><span class="eyebrow">Pravi omjer</span>${fusion(r.words, r.domIdx, 'lg')}</div></div>
        <div class="rcol">${hero}${rows ? `<ul class="reslist">${rows}</ul>` : (mine ? '' : '<p class="muted">Niko nije pogađao.</p>')}
          ${r.drawerBonus ? `<p class="bonus">${icon('brush')}<span>${esc(r.authorName)}: +${r.drawerBonus} za crtanje</span></p>` : ''}
          <h3 class="sub-h">Bodovi</h3>${leaderboard(s, deltas)}</div></div>
      ${isHost(s) ? `<div class="actions"><button class="btn" data-act="skip">Dalje${icon('arrow')}</button></div>` : ''}
      <p class="sr-only">Dominantno: ${esc(dom.word)} ${dom.pct}%</p></div>`);
  }

  /* ---------- GAME OVER ---------- */
  function gameover(s) {
    const list = s.players.slice().sort((a, b) => b.score - a.score);
    const pod = list.slice(0, 3).map((p, i) => `<div class="pod p${i + 1}" style="--i:${i}">${i === 0 ? icon('trophy') : ''}<span class="medal">${i + 1}</span><b>${esc(p.name)}</b><em>${p.score}</em></div>`).join('');
    const gal = (s.gallery || []).map((g) => `<div class="gitem">${imgCard(g.id, 'Crtež - ' + g.authorName)}
      <div class="gcap"><b>${esc(g.authorName)}</b> · runda ${g.round}<br>${g.words.map((w, i) => `${i === g.domIdx ? '<b>' : ''}${esc(w.word)} ${w.pct}%${i === g.domIdx ? '</b>' : ''}`).join(' / ')}</div></div>`).join('');
    set(`<div class="over"><h1>${icon('trophy')}Kraj igre</h1><div class="podium">${pod}</div>
      <div class="panel">${leaderboard(s)}</div>
      <div class="actions">${isHost(s) ? `<button class="btn big" data-act="lobby">${icon('refresh')}Igraj ponovo (lobby)</button>` : '<p class="waiting"><span class="wdots"><i></i><i></i><i></i></span>Host odlučuje o novoj igri…</p>'}
        <button class="btn ghost danger" data-act="leave">${icon('leave')}Izađi</button></div>
      <h3 class="sub-h">Galerija crteža</h3><div class="gallery">${gal}</div></div>`);
  }

  /* ---------- render ---------- */
  function screenKey(s) {
    const m = me(s);
    switch (s.phase) {
      case 'LOBBY': return 'lobby' + JSON.stringify([s.players.map((p) => [p.id, p.connected]), s.settings, s.hostId]);
      case 'COUNTDOWN': return 'cd' + s.round;
      case 'DRAWING': case 'SUBMITTING': return (m && m.submitted ? 'wait' : 'draw') + s.round;
      case 'GUESSING': return 'g' + (s.drawing && s.drawing.id) + (s.guess ? (s.guess.author ? 'a' : s.guess.stage + (s.guess.chosen || '')) : '');
      case 'REVEAL': return 'rev' + (s.drawing && s.drawing.id) + s.hostId;
      case 'GAME_OVER': return 'over' + s.hostId + s.players.length;
      default: return s.phase;
    }
  }
  function render(s) {
    const k = screenKey(s);
    if (k !== key) {
      cleanup(); key = k;
      switch (s.phase) {
        case 'LOBBY': lobby(s); break;
        case 'COUNTDOWN': countdown(s); break;
        case 'DRAWING': case 'SUBMITTING': (me(s) && me(s).submitted) || !s.task ? waitScreen(s) : drawing(s); break;
        case 'GUESSING': guessing(s); break;
        case 'REVEAL': reveal(s); break;
        case 'GAME_OVER': gameover(s); break;
        default:
      }
    }
    // lagana osvježavanja bez ponovnog crtanja ekrana
    const cb = $('#chipbox'); if (cb) cb.innerHTML = chips(s, s.phase === 'GUESSING' ? s.answered : null);
    const dc = $('#doneCount'); if (dc) dc.textContent = `gotovo ${s.players.filter((p) => p.submitted).length}/${s.players.length}`;
    tick();
  }
  function onImage(id) {
    const src = App.images.get(id);
    document.querySelectorAll(`img[data-img="${CSS.escape(id)}"]`).forEach((el) => { el.src = src; });
  }
  function onError(msg) { const e = $('#homeErr'); if (e) e.textContent = msg; }

  /* ---------- timer / tick ---------- */
  function tick() {
    const s = App.state; if (!s) return;
    const rem = s.endsAt - now(), m = me(s);
    const tt = $('#timerTxt');
    if (tt) {
      tt.textContent = fmt(rem);
      const tm = $('#timer');
      tm.classList.toggle('urgent', rem <= 10000 && rem > 0);
      tm.classList.toggle('low', rem > 10000 && rem <= Math.min(30000, (s.phaseMs || 0) * 0.3));
      const bar = $('#tbar'); if (bar && s.phaseMs) bar.style.width = Math.max(0, Math.min(100, rem / s.phaseMs * 100)) + '%';
    }
    const big = $('#bigcount');
    if (s.phase === 'DRAWING' && !(m && m.submitted) && rem > 0 && rem <= 5000) {
      const n = String(Math.ceil(rem / 1000));
      if (big.textContent !== n) { big.textContent = n; big.classList.remove('pop'); void big.offsetWidth; big.classList.add('pop'); }
    } else if (big.textContent) big.textContent = '';
    if (s.phase === 'COUNTDOWN') {
      const el = $('#cdnum');
      if (el) { const n = Math.ceil(rem / 1000), txt = n > 0 ? String(n) : 'CRTAJ!'; if (el.textContent !== txt) { el.textContent = txt; el.classList.toggle('go', n <= 0); el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); } }
    }
    if (s.phase === 'REVEAL') { const rb = $('#revbar'); if (rb && s.phaseMs) rb.style.width = Math.max(0, rem / s.phaseMs * 100) + '%'; }
    if (board && !local.sent && (s.phase === 'SUBMITTING' || (s.phase === 'DRAWING' && rem <= 0))) submitDrawing();
  }

  /* ---------- akcije ---------- */
  function act(a, d) {
    const s = App.state;
    switch (a) {
      case 'create': case 'join': {
        const name = $('#nick').value.trim();
        if (!name) { $('#homeErr').textContent = 'Upiši nadimak.'; return; }
        localStorage.setItem('dr_nick', name);
        if (a === 'join') {
          const code = $('#code').value.trim().toUpperCase();
          if (code.length < 5) { $('#homeErr').textContent = 'Upiši kod rooma (5 znakova).'; return; }
          App.send({ type: 'join', name, code });
        } else App.send({ type: 'create', name });
        break;
      }
      case 'copy': {
        const url = location.origin + '/?room=' + s.code;
        (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => UI.toast('Link kopiran – pošalji prijateljima'), () => UI.toast(url, 8000));
        break;
      }
      case 'setMax': App.send({ type: 'settings', maxPlayers: +d.v, drawTime: s.settings.drawTime, rounds: s.settings.rounds }); break;
      case 'setTime': App.send({ type: 'settings', maxPlayers: s.settings.maxPlayers, drawTime: +d.v, rounds: s.settings.rounds }); break;
      case 'rounds': App.send({ type: 'settings', maxPlayers: s.settings.maxPlayers, drawTime: s.settings.drawTime, rounds: Math.max(1, Math.min(10, s.settings.rounds + +d.v)) }); break;
      case 'start': App.send({ type: 'start' }); break;
      case 'done': if (confirm('Završiti crtanje?')) submitDrawing(); break;
      case 'word':
        if (local.locked) return; local.locked = true;
        document.querySelectorAll('.opt').forEach((o) => { o.disabled = true; });
        App.send({ type: 'guessWord', index: +d.i }); break;
      case 'ratio':
        if (local.locked) return; local.locked = true;
        document.querySelectorAll('[data-act="ratio"],#rs,.rb').forEach((o) => { o.disabled = true; });
        App.send({ type: 'guessRatio', value: local.val }); break;
      case 'skip': App.send({ type: 'skip' }); break;
      case 'lobby': App.send({ type: 'lobby' }); break;
      case 'leave': if (confirm('Izaći iz rooma?')) { App.send({ type: 'leave' }); } break;
      case 'zoom': UI.lightbox(App.images.get(d.id), d.name); break;
      case 'save': UI.saveImage(App.images.get(d.id), d.name); break;
      default:
    }
  }
  function init() {
    root().addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]'); if (!el || el.disabled) return;
      e.stopPropagation(); act(el.dataset.act, el.dataset);
    });
    root().addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.id === 'nick') act($('#code') && $('#code').value ? 'join' : 'create');
      if (e.key === 'Enter' && e.target.id === 'code') act('join');
    });
    setInterval(tick, 100);
  }

  return { init, home, render, onImage, onError };
})();
