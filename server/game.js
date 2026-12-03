'use strict';
// Game state machine za jednu sobu. Server je autoritativan: faze, timeri, nagrade, glasovi i rezultati
// postoje samo ovdje; klijent dobiva isključivo `viewFor(playerId)`.
//
// Tok: SLOGAN_SUBMISSION → DRAWING_SUBMISSION → SHIRT_GENERATION → [ROUND_INTRO → (BATTLE_INTRO → VOTING →
//      (TIE_BREAK) → BATTLE_RESULTS)* → ROUND_RESULTS]* → (SEMIFINALS) → FINAL → ... → GAME_RESULTS

const crypto = require('crypto');
const config = require('./config');
const { PHASES } = require('./phases');
const { GameError, randomId, cleanText, pickOne } = require('./util');
const { Economy } = require('./economy');
const { buildShirts } = require('./shirts');
const { Tournament } = require('./tournament');
const { validateDrawing } = require('./drawings');
const { Commentator } = require('./commentary');
const { SLOGAN_THEMES, DRAW_PROMPTS, HOUSE_SLOGANS } = require('./content');

const FONT_SET = new Set(config.FONTS);
const hasLetterOrDigit = /[\p{L}\p{N}]/u;

class Game {
  /** @param hooks.onChange() – stanje se promijenilo; hooks.onAbort(msg) – prekini igru i vrati sobu u lobby */
  constructor(room, hooks) {
    this.room = room;
    this.hooks = hooks;
    this.disposed = false;

    this.playerIds = [...room.players.values()].filter((p) => !p.left).map((p) => p.id);
    this.rounds = room.settings.rounds;
    this.perRound = this.playerIds.length;
    this.studioOptions = new Map();
    this.economy = new Economy(this.playerIds);
    this.comments = new Commentator();

    this.phaseSeq = 0;
    this.timer = null;
    this.phaseEndsAt = null;
    this.phaseMs = 0;

    this.slogans = new Map();    // id → { id, text, authorId }
    this.sloganKeys = new Set(); // mala slova, za otkrivanje duplikata
    this.drawings = new Map();   // id → { id, authorId, png }
    this.progress = new Map(this.playerIds.map((id) => [id, {
      sloganIds: [], drawingIds: [], doneSlogan: false, doneDrawing: false, ready: false, reqIds: new Set(),
    }]));

    this.shirts = new Map();
    this.tournament = null;
    this.battle = null;
    this.battleSeq = 0;
    this.history = [];
    this.introComment = null;
    this.summary = null;

    this.contentRound = 1;
    this.roundShirtIds = Array.from({ length: this.rounds }, () => []);
    this.roundSloganIds = Array.from({ length: this.rounds }, () => []);
    this.roundDrawingIds = Array.from({ length: this.rounds }, () => []);
    this.sloganTheme = pickOne(SLOGAN_THEMES);
    this.drawPrompt = pickOne(DRAW_PROMPTS);
  }

  // ---------- Upravljanje fazama i timerima ----------

  start() {
    this.enter(PHASES.SLOGAN_SUBMISSION, (this.room.settings.sloganSeconds || Math.round(config.SLOGAN.durationMs / 1000)) * 1000);
  }

  enter(phase, ms) {
    this.clearTimer();
    this.phaseSeq += 1;
    this.room.phase = phase;
    this.phaseMs = ms ? config.scaleTime(ms) : 0;
    this.phaseEndsAt = ms ? Date.now() + this.phaseMs : null;
    if (ms) {
      const seq = this.phaseSeq;
      // Stari timer nikad ne smije promijeniti novu fazu: provjera `seq`.
      this.timer = setTimeout(() => { if (!this.disposed && seq === this.phaseSeq) this.advance(); }, this.phaseMs);
      this.timer.unref();
    }
    this.hooks.onChange();
  }

  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  dispose() {
    this.disposed = true;
    this.clearTimer();
  }

  /** Prelazak na sljedeću fazu (istek vremena ili svi završili ranije). */
  advance() {
    switch (this.room.phase) {
      case PHASES.SLOGAN_SUBMISSION: return this.enter(PHASES.DRAWING_SUBMISSION, (this.room.settings.drawingSeconds || Math.round(config.DRAWING.durationMs / 1000)) * 1000);
      case PHASES.DRAWING_SUBMISSION: return this.finishDrawing();
      case PHASES.SHIRT_GENERATION: return this.finishStudio();
      case PHASES.ROUND_INTRO: return this.startBattle();
      case PHASES.BATTLE_INTRO: return this.startVoting();
      case PHASES.VOTING:
      case PHASES.TIE_BREAK: return this.closeVoting();
      case PHASES.BATTLE_RESULTS: return this.afterBattleResults();
      case PHASES.ROUND_RESULTS: return this.afterRoundResults();
      case PHASES.SEMIFINALS:
      case PHASES.FINAL: return this.startBattle();
      default: return undefined;
    }
  }

  connectedParticipants() {
    return this.playerIds.filter((id) => {
      const p = this.room.players.get(id);
      return p && p.connected && !p.left;
    });
  }

  /** Poziva se kad se neko veže/odveže: neaktivan igrač ne smije blokirati fazu. */
  onConnectionChange() {
    if (this.disposed) return;
    this.checkEarlyFinish();
    this.checkAllVoted();
  }

  checkEarlyFinish() {
    const flag = { [PHASES.SLOGAN_SUBMISSION]: 'doneSlogan', [PHASES.DRAWING_SUBMISSION]: 'doneDrawing', [PHASES.SHIRT_GENERATION]: 'ready' }[this.room.phase];
    if (!flag) return;
    const connected = this.connectedParticipants();
    if (connected.length > 0 && connected.every((id) => this.progress.get(id)[flag])) this.advance();
  }

  progressOf(playerId) {
    const prog = this.progress.get(playerId);
    const player = this.room.players.get(playerId);
    if (!prog || !player || player.left) throw new GameError('NOT_PARTICIPANT', 'Ne učestvuješ u ovoj igri.');
    return prog;
  }

  requirePhase(...phases) {
    if (!phases.includes(this.room.phase)) throw new GameError('WRONG_PHASE', 'Ta radnja trenutno nije moguća.');
  }

  // ---------- Slogani ----------

  submitSlogan(playerId, payload) {
    this.requirePhase(PHASES.SLOGAN_SUBMISSION);
    const prog = this.progressOf(playerId);
    const cfg = config.SLOGAN;
    const reqId = typeof payload.reqId === 'string' ? payload.reqId.slice(0, 64) : null;
    if (reqId && prog.reqIds.has(reqId)) return { duplicate: true, count: prog.sloganIds.length };
    if (prog.doneSlogan) throw new GameError('ALREADY_DONE', 'Već si završio s pisanjem slogana.');
    if (prog.sloganIds.length >= cfg.maxPerPlayer) throw new GameError('LIMIT_REACHED', `Najviše ${cfg.maxPerPlayer} slogana po igraču.`);

    const text = cleanText(payload.text, 1000);
    if (text.length < cfg.minLength || !hasLetterOrDigit.test(text)) throw new GameError('INVALID_SLOGAN', 'Upiši pravi slogan (bar nekoliko znakova).');
    if (text.length > cfg.maxLength) throw new GameError('SLOGAN_TOO_LONG', `Slogan može imati najviše ${cfg.maxLength} znakova.`);
    if (text.length >= 6 && new Set(text.toLowerCase()).size < 3) throw new GameError('INVALID_SLOGAN', 'Taj slogan izgleda kao spam.');
    const key = text.toLocaleLowerCase();
    if (this.sloganKeys.has(key)) throw new GameError('DUPLICATE_SLOGAN', 'Taj slogan je već poslan. Smisli drugi.');

    const slogan = { id: randomId(6), text, authorId: playerId };
    this.slogans.set(slogan.id, slogan);
    this.sloganKeys.add(key);
    prog.sloganIds.push(slogan.id);
    this.roundSloganIds[this.contentRound - 1].push(slogan.id);
    if (reqId) prog.reqIds.add(reqId);
    this.economy.award(playerId, 'writing', cfg.reward, `slogan:${slogan.id}`);
    if (prog.sloganIds.length >= cfg.maxPerPlayer) prog.doneSlogan = true;
    this.hooks.onChange();
    this.checkEarlyFinish();
    return { count: prog.sloganIds.length };
  }

  finishSlogans(playerId) {
    this.requirePhase(PHASES.SLOGAN_SUBMISSION);
    this.progressOf(playerId).doneSlogan = true;
    this.hooks.onChange();
    this.checkEarlyFinish();
    return {};
  }

  // ---------- Crteži ----------

  submitDrawing(playerId, payload) {
    this.requirePhase(PHASES.DRAWING_SUBMISSION);
    const prog = this.progressOf(playerId);
    const cfg = config.DRAWING;
    const reqId = typeof payload.reqId === 'string' ? payload.reqId.slice(0, 64) : null;
    if (reqId && prog.reqIds.has(reqId)) return { duplicate: true, count: prog.drawingIds.length };
    if (prog.doneDrawing) throw new GameError('ALREADY_DONE', 'Već si završio s crtanjem.');
    if (prog.drawingIds.length >= cfg.maxPerPlayer) throw new GameError('LIMIT_REACHED', `Najviše ${cfg.maxPerPlayer} crteža po igraču.`);

    const { png } = validateDrawing(payload.data);
    const drawing = { id: randomId(8), authorId: playerId, png };
    this.drawings.set(drawing.id, drawing);
    prog.drawingIds.push(drawing.id);
    this.roundDrawingIds[this.contentRound - 1].push(drawing.id);
    if (reqId) prog.reqIds.add(reqId);
    this.economy.award(playerId, 'drawing', cfg.reward, `drawing:${drawing.id}`);
    if (prog.drawingIds.length >= cfg.maxPerPlayer) prog.doneDrawing = true;
    this.hooks.onChange();
    this.checkEarlyFinish();
    return { count: prog.drawingIds.length };
  }

  finishDrawings(playerId) {
    this.requirePhase(PHASES.DRAWING_SUBMISSION);
    this.progressOf(playerId).doneDrawing = true;
    this.hooks.onChange();
    this.checkEarlyFinish();
    return {};
  }

  finishDrawing() {
    const idx = this.contentRound - 1;
    const sloganPool = this.roundSloganIds[idx].map((id) => this.slogans.get(id)).filter(Boolean);
    const drawingPool = this.roundDrawingIds[idx].map((id) => this.drawings.get(id)).filter(Boolean);
    // Crteži iz prethodne kreativne runde ne smiju prikriti činjenicu da
    // u ovoj rundi niko nije poslao crtež.
    if (drawingPool.length === 0) {
      this.hooks.onAbort('Nitko nije poslao nijedan crtež u ovoj rundi, pa se igra ne može nastaviti. Vraćam vas u lobby.');
      return;
    }
    const list = buildShirts({
      slogans: sloganPool,
      drawings: drawingPool,
      playerIds: this.playerIds,
      count: this.playerIds.length,
      perRound: this.playerIds.length,
    });
    this.assignStudioOptions(sloganPool, drawingPool);
    // Početni prikaz također koristi samo opcije dodijeljene vlasniku majice.
    for (const shirt of list) {
      const options = this.studioOptions.get(shirt.ownerId);
      if (options && options.slogans.length) {
        const slogan = options.slogans[0];
        shirt.slogan = { id: slogan.id, text: slogan.text, authorId: slogan.authorId };
      } else {
        const i = Math.floor(Math.random() * HOUSE_SLOGANS.length);
        shirt.slogan = { id: `house${i}`, text: HOUSE_SLOGANS[i], authorId: null };
      }
      if (options && options.drawings.length) {
        const drawing = options.drawings[0];
        shirt.drawing = { id: drawing.id, authorId: drawing.authorId };
      }
    }
    list.forEach((shirt, i) => {
      // buildShirts numbers shirts from 1 each call; make IDs globally unique across creative rounds.
      shirt.id = `r${this.contentRound}-${shirt.id}`;
      shirt.number = i + 1;
    });
    this.roundShirtIds[idx] = list.map((shirt) => shirt.id);
    list.forEach((shirt) => this.shirts.set(shirt.id, shirt));
    this.enter(PHASES.SHIRT_GENERATION, (this.room.settings.studioSeconds || 90) * 1000);
  }

  /** Dodjeljuje različite, približno jednako raspoređene opcije svakom igraču. */
  assignStudioOptions(slogans, drawings) {
    this.studioOptions.clear();
    const { shuffle } = require('./util');
    const allocate = (items, target, playerId) => {
      const eligible = items.filter((item) => item.authorId !== playerId);
      if (!eligible.length) return [];
      // Mijenjamo redoslijed za svakog igrača, uz prednost stavkama koje su rjeđe dodijeljene.
      const selected = [];
      const candidates = shuffle(eligible);
      const counts = this._studioUsage || (this._studioUsage = { slogans: new Map(), drawings: new Map() });
      const key = items === slogans ? 'slogans' : 'drawings';
      while (selected.length < Math.min(target, candidates.length)) {
        candidates.sort((a, b) => (counts[key].get(a.id) || 0) - (counts[key].get(b.id) || 0));
        const min = counts[key].get(candidates[0].id) || 0;
        const tied = candidates.filter((item) => (counts[key].get(item.id) || 0) === min);
        const picked = tied[Math.floor(Math.random() * tied.length)];
        selected.push(picked);
        candidates.splice(candidates.findIndex((item) => item.id === picked.id), 1);
        counts[key].set(picked.id, (counts[key].get(picked.id) || 0) + 1);
      }
      return selected;
    };
    this._studioUsage = { slogans: new Map(), drawings: new Map() };
    // Svi igrači dobiju najviše 12 slogana i 5 crteža; setovi se razlikuju i autor ne vidi svoj sadržaj.
    for (const playerId of this.playerIds) {
      const assignedSlogans = allocate(slogans, 12, playerId);
      const assignedDrawings = allocate(drawings, 5, playerId);
      this.studioOptions.set(playerId, { slogans: assignedSlogans, drawings: assignedDrawings });
    }
  }

  drawingPng(drawingId) {
    const d = this.drawings.get(drawingId);
    return d ? d.png : null;
  }

  // ---------- Studio (pregled majica i izbor fonta) ----------

  setDesign(playerId, payload) {
    this.requirePhase(PHASES.SHIRT_GENERATION);
    this.progressOf(playerId);
    const shirt = this.shirts.get(payload.shirtId);
    if (!shirt || shirt.ownerId !== playerId) throw new GameError('NOT_OWNER', 'To nije tvoja majica.');
    let slogan = this.slogans.get(payload.sloganId);
    const houseMatch = typeof payload.sloganId === 'string' && /^house(\d+)$/.exec(payload.sloganId);
    if (!slogan && houseMatch && HOUSE_SLOGANS[Number(houseMatch[1])]) {
      slogan = { id: payload.sloganId, text: HOUSE_SLOGANS[Number(houseMatch[1])], authorId: null };
    }
    const drawing = this.drawings.get(payload.drawingId);
    if (!slogan || !drawing) throw new GameError('INVALID_DESIGN', 'Izabrani slogan ili crtež ne postoji.');
    if (slogan.authorId === playerId || drawing.authorId === playerId) {
      throw new GameError('OWN_CONTENT', 'Na svojoj majici možeš koristiti samo slogane i crteže drugih igrača.');
    }
    const options = this.studioOptions.get(playerId);
    if (options && (!(options.slogans.some((item) => item.id === slogan.id) || (!options.slogans.length && /^house\d+$/.test(slogan.id))) || !options.drawings.some((item) => item.id === drawing.id))) {
      throw new GameError('CONTENT_NOT_ASSIGNED', 'Ovaj sadržaj nije u tvojoj dodijeljenoj ponudi.');
    }
    shirt.slogan = { id: slogan.id, text: slogan.text, authorId: slogan.authorId };
    shirt.drawing = { id: drawing.id, authorId: drawing.authorId };
    this.hooks.onChange();
    return {};
  }

  setFont(playerId, payload) {
    this.requirePhase(PHASES.SHIRT_GENERATION);
    this.progressOf(playerId);
    const shirt = this.shirts.get(payload.shirtId);
    if (!shirt || shirt.ownerId !== playerId) throw new GameError('NOT_OWNER', 'To nije tvoja majica.');
    if (!FONT_SET.has(payload.font)) throw new GameError('INVALID_FONT', 'Nepoznat font.');
    shirt.font = payload.font; // mijenja se samo izgled; tekst slogana ostaje isti
    this.hooks.onChange();
    return {};
  }

  studioReady(playerId) {
    this.requirePhase(PHASES.SHIRT_GENERATION);
    this.progressOf(playerId).ready = true;
    this.hooks.onChange();
    this.checkEarlyFinish();
    return {};
  }

  // ---------- Turnir i borbe ----------

  finishStudio() {
    if (this.contentRound === 1) {
      // Reserve the second-round slot; it is filled only after players create fresh content.
      const placeholders = Array.from({ length: this.playerIds.length * (this.rounds - 1) }, (_, i) => `pending-${i}`);
      this.tournament = new Tournament({ rounds: this.rounds, shirtIds: [...this.roundShirtIds[0], ...placeholders], perRound: this.playerIds.length });
      this.enter(PHASES.ROUND_INTRO, config.TIMINGS.roundIntro);
      return;
    }
    // Round 2 has its own slogans, drawings and shirts. Only now can its bracket begin.
    this.tournament.groups[this.contentRound - 1] = [...this.roundShirtIds[this.contentRound - 1]];
    this.tournament.beginRound(this.contentRound - 1);
    this.enter(PHASES.ROUND_INTRO, config.TIMINGS.roundIntro);
  }

  startTournament() {
    this.finishStudio();
  }

  beginCreativeRoundTwo() {
    this.contentRound += 1;
    this.sloganTheme = pickOne(SLOGAN_THEMES);
    this.drawPrompt = pickOne(DRAW_PROMPTS);
    for (const prog of this.progress.values()) {
      prog.sloganIds = [];
      prog.drawingIds = [];
      prog.doneSlogan = false;
      prog.doneDrawing = false;
      prog.ready = false;
      prog.reqIds = new Set();
    }
    this.enter(PHASES.SLOGAN_SUBMISSION, (this.room.settings.sloganSeconds || Math.round(config.SLOGAN.durationMs / 1000)) * 1000);
  }

  startBattle() {
    const spec = this.tournament.peek();
    const a = this.shirts.get(spec.aId);
    const b = this.shirts.get(spec.bId);
    a.revealed = true;
    b.revealed = true;
    const labels = {
      ROUND: `RUNDA ${spec.roundNo} OD ${this.rounds} • BORBA ${spec.index}/${spec.total}`,
      SEMI: `POLUFINALE ${spec.index}`,
      FINAL: 'VELIKO FINALE',
    };
    this.battle = {
      id: `b${++this.battleSeq}`, kind: spec.kind, roundNo: spec.roundNo, decider: spec.decider,
      label: labels[spec.kind], aId: a.id, bId: b.id, state: 'ACTIVE', // PENDING (u planu) → ACTIVE → VOTING → COMPLETED
      votes: new Map(), voters: new Set(), tieRound: 0, firstTally: null, tally: null, result: null,
      eligibleIds: this.playerIds.filter((id) => {
        const p = this.room.players.get(id);
        // Svi igrači smiju glasati, uključujući vlasnike majica i autore slogana/crteža.
        return p && !p.left;
      }),
    };
    this.introComment = spec.kind === 'FINAL' ? this.comments.pick('final') : null;
    this.enter(PHASES.BATTLE_INTRO, config.TIMINGS.battleIntro);
  }

  startVoting() {
    this.battle.state = 'VOTING';
    this.enter(PHASES.VOTING, config.TIMINGS.voting);
    this.checkAllVoted();
  }

  vote(playerId, payload) {
    this.requirePhase(PHASES.VOTING, PHASES.TIE_BREAK);
    const b = this.battle;
    if (!b || b.state !== 'VOTING' || payload.battleId !== b.id) throw new GameError('WRONG_BATTLE', 'Ta borba je već završena.');
    this.progressOf(playerId);
    if (!b.eligibleIds.includes(playerId)) throw new GameError('NOT_ELIGIBLE', 'Ne možeš glasati u ovoj borbi.');
    if (payload.shirtId !== b.aId && payload.shirtId !== b.bId) throw new GameError('INVALID_SHIRT', 'Nepoznata majica.');
    const existing = b.votes.get(playerId);
    if (existing) {
      if (existing === payload.shirtId) return { duplicate: true }; // slučajan dupli klik
      throw new GameError('ALREADY_VOTED', 'Glas je već zabilježen i ne može se mijenjati.');
    }
    b.votes.set(playerId, payload.shirtId);
    b.voters.add(playerId);
    this.hooks.onChange();
    this.checkAllVoted();
    return {};
  }

  /** Svi povezani glasači su glasali → zatvori glasanje odmah. Nepovezani ne blokiraju. */
  checkAllVoted() {
    const b = this.battle;
    if (!b || b.state !== 'VOTING') return;
    if (this.room.phase !== PHASES.VOTING && this.room.phase !== PHASES.TIE_BREAK) return;
    const connectedVoters = b.eligibleIds.filter((id) => this.connectedParticipants().includes(id));
    if (connectedVoters.length > 0 && connectedVoters.every((id) => b.votes.has(id))) this.closeVoting();
  }

  closeVoting() {
    const b = this.battle;
    if (!b || b.state !== 'VOTING') return;
    const tally = { a: 0, b: 0 };
    for (const shirtId of b.votes.values()) tally[shirtId === b.aId ? 'a' : 'b'] += 1;
    b.tally = tally;

    if (tally.a !== tally.b) return this.resolve(tally.a > tally.b ? b.aId : b.bId, b.tieRound ? 'REVOTE' : 'VOTES');

    // Izjednačeno. 1) kratko ponovno glasanje; 2) pravilo: više prethodnih pobjeda; 3) više ukupnih glasova; 4) bacanje novčića.
    const hasConnectedVoters = b.eligibleIds.some((id) => this.connectedParticipants().includes(id));
    if (b.tieRound === 0 && tally.a + tally.b > 0 && hasConnectedVoters) {
      b.tieRound = 1;
      b.firstTally = { ...tally };
      b.votes = new Map();
      this.enter(PHASES.TIE_BREAK, config.TIMINGS.tieBreak);
      return undefined;
    }
    const a = this.shirts.get(b.aId);
    const other = this.shirts.get(b.bId);
    let winnerId;
    let reason;
    if (a.wins !== other.wins) { winnerId = a.wins > other.wins ? a.id : other.id; reason = 'WINS'; }
    else if (a.votesReceived !== other.votesReceived) { winnerId = a.votesReceived > other.votesReceived ? a.id : other.id; reason = 'VOTES_TOTAL'; }
    else { winnerId = crypto.randomInt(2) === 0 ? a.id : other.id; reason = 'COIN'; }
    return this.resolve(winnerId, reason, tally.a + tally.b === 0 && !b.firstTally);
  }

  resolve(winnerId, reason, noVotes = false) {
    const b = this.battle;
    if (b.state === 'COMPLETED') return; // ista borba se ne smije završiti dvaput
    b.state = 'COMPLETED';
    const loserId = winnerId === b.aId ? b.bId : b.aId;
    const winner = this.shirts.get(winnerId);
    const loser = this.shirts.get(loserId);
    const endedStreak = loser.streak;

    winner.wins += 1;
    winner.streak += 1;
    winner.bestStreak = Math.max(winner.bestStreak, winner.streak);
    loser.losses += 1;
    loser.streak = 0;
    loser.eliminated = true; // poražena majica ispada, ali ostaje u historiji
    const a = this.shirts.get(b.aId);
    const other = this.shirts.get(b.bId);
    a.votesReceived += b.tally.a;
    other.votesReceived += b.tally.b;

    const awards = this.payBattle(b, winner);
    const tied = reason === 'WINS' || reason === 'VOTES_TOTAL' || reason === 'COIN';
    const comment = this.comments.forResult({
      isFinal: b.kind === 'FINAL', streak: winner.streak, endedStreak, tied, noVotes, a: b.tally.a, b: b.tally.b,
    });
    const next = this.tournament.recordResult(winnerId);

    b.result = {
      winnerId, loserId, reason, noVotes, tally: b.tally, firstTally: b.firstTally, comment, awards,
      winnerStreak: winner.streak, endedStreak, next,
    };
    this.history.push({
      id: b.id, kind: b.kind, label: b.label, aId: b.aId, bId: b.bId, winnerId, tally: b.tally, reason, streak: winner.streak,
    });
    this.enter(PHASES.BATTLE_RESULTS, config.TIMINGS.battleResults);
  }

  /** Isplate za borbu. Ključevi događaja sprečavaju duple isplate. @returns lista isplata za prikaz */
  payBattle(b, winner) {
    const eco = config.ECONOMY;
    const list = [];
    const pay = (playerId, category, amount, eventKey, reason) => {
      if (playerId && this.economy.award(playerId, category, amount, eventKey)) {
        list.push({ playerId, amount, category, reason });
        return amount;
      }
      return 0;
    };

    const kind = b.kind === 'FINAL' ? 'final' : b.kind === 'SEMI' ? 'semi' : b.decider ? 'roundFinal' : 'normal';
    const reasons = { normal: 'Pobjeda majice', roundFinal: 'Pobjeda u završnici runde', semi: 'Pobjeda u polufinalu', final: 'Pobjeda u finalu!' };
    winner.earned += pay(winner.ownerId, 'wins', eco.winRewards[kind], `battle:${b.id}:win`, reasons[kind]);
    if (winner.streak >= 2) {
      const amount = eco.streakBonus[Math.min(winner.streak, 4)];
      winner.earned += pay(winner.ownerId, 'streak', amount, `battle:${b.id}:streak`, `Hot Streak ×${winner.streak}`);
    }
    if (!winner.authorPaid) {
      winner.authorPaid = true; // kreativni bonus: jednom po majici
      pay(winner.slogan.authorId, 'writing', eco.authorBonus, `author:slogan:${winner.id}`, 'Tvoj slogan na pobjedničkoj majici');
      pay(winner.drawing.authorId, 'drawing', eco.authorBonus, `author:drawing:${winner.id}`, 'Tvoj crtež na pobjedničkoj majici');
    }
    for (const voterId of b.voters) pay(voterId, 'voting', eco.voteReward, `vote:${b.id}:${voterId}`, 'Učešće u glasanju');
    return list;
  }

  afterBattleResults() {
    const next = this.battle.result.next;
    if (next.nextStage === 'DONE') return this.finishGame();
    if (next.roundEnded) return this.enter(PHASES.ROUND_RESULTS, config.TIMINGS.roundResults);
    if (next.nextStage === 'SAME') return this.startBattle();
    return this.enterStageIntro(next.nextStage);
  }

  afterRoundResults() {
    const stage = this.battle.result.next.nextStage;
    if (stage === 'ROUND' && this.contentRound < this.rounds) return this.beginCreativeRoundTwo();
    if (stage === 'ROUND') return this.enter(PHASES.ROUND_INTRO, config.TIMINGS.roundIntro);
    return this.enterStageIntro(stage);
  }

  enterStageIntro(stage) {
    if (stage === 'SEMIS') return this.enter(PHASES.SEMIFINALS, config.TIMINGS.stageIntro);
    this.introComment = this.comments.pick('final');
    return this.enter(PHASES.FINAL, config.TIMINGS.stageIntro);
  }

  finishGame() {
    for (const shirt of this.shirts.values()) shirt.revealed = true;
    const champion = this.shirts.get(this.tournament.finalWinner);
    const votesByAuthor = new Map();
    for (const shirt of this.shirts.values()) {
      const id = shirt.slogan.authorId;
      if (id) votesByAuthor.set(id, (votesByAuthor.get(id) || 0) + shirt.votesReceived);
    }
    const top = (entries) => entries.sort((x, y) => y[1] - x[1])[0];
    const sloganTop = top([...votesByAuthor.entries()]);
    const drawerTop = top(this.playerIds.map((id) => [id, this.progress.get(id).drawingIds.length]));
    const streakTop = [...this.shirts.values()].sort((x, y) => y.bestStreak - x.bestStreak || y.wins - x.wins)[0];
    this.summary = {
      championId: champion.id,
      awards: {
        sloganAuthor: sloganTop && sloganTop[1] > 0 ? { playerId: sloganTop[0], votes: sloganTop[1] } : null,
        drawer: drawerTop && drawerTop[1] > 0 ? { playerId: drawerTop[0], count: drawerTop[1] } : null,
        streakShirt: streakTop && streakTop.bestStreak > 0 ? { shirtId: streakTop.id, best: streakTop.bestStreak } : null,
      },
    };
    this.introComment = this.comments.pick('champion');
    this.enter(PHASES.GAME_RESULTS, 0);
  }

  // ---------- Pogled na stanje za jednog igrača ----------

  shirtView(s) {
    return {
      id: s.id, number: s.number, slogan: s.slogan.text, sloganId: s.slogan.id, drawingId: s.drawing.id, font: s.font, fabric: s.fabric, ownerId: s.ownerId,
      sloganAuthorId: s.slogan.authorId, drawingAuthorId: s.drawing.authorId,
      drawingUrl: `/d/${this.room.code}/${s.drawing.id}.png`,
      wins: s.wins, losses: s.losses, streak: s.streak, bestStreak: s.bestStreak, earned: s.earned, eliminated: s.eliminated,
    };
  }

  /** Majice koje igrač smije vidjeti: otkrivene u borbi, a u studiju i njegove vlastite. */
  visibleShirts(playerId) {
    const studio = this.room.phase === PHASES.SHIRT_GENERATION;
    const out = {};
    for (const s of this.shirts.values()) {
      if (s.revealed || (studio && s.ownerId === playerId)) out[s.id] = this.shirtView(s);
    }
    return out;
  }

  battleView(playerId) {
    const b = this.battle;
    if (!b) return null;
    const a = this.shirts.get(b.aId);
    const other = this.shirts.get(b.bId);
    return {
      id: b.id, kind: b.kind, label: b.label, roundNo: b.roundNo, decider: b.decider, state: b.state, tieRound: b.tieRound,
      aId: b.aId, bId: b.bId,
      eligible: b.eligibleIds.includes(playerId),
      ownerSide: a.ownerId === playerId ? 'a' : other.ownerId === playerId ? 'b' : null,
      voterCount: b.eligibleIds.filter((id) => !this.room.players.get(id).left).length,
      votedCount: b.votes.size,
      myVote: b.votes.get(playerId) || null,
      firstTally: b.firstTally,       // poznato tek nakon što je prvo glasanje zatvoreno (izjednačeno)
      result: b.state === 'COMPLETED' ? b.result : null, // rezultat se otkriva tek kad se borba završi
    };
  }

  viewFor(playerId) {
    const phase = this.room.phase;
    const prog = this.progress.get(playerId);
    const ended = phase === PHASES.GAME_RESULTS;
    const view = {
      seq: this.phaseSeq, phaseEndsAt: this.phaseEndsAt, phaseMs: this.phaseMs,
      rounds: this.rounds, perRound: this.perRound, participant: !!prog,
      roster: this.playerIds.map((id) => {
        const p = this.room.players.get(id);
        return { id, name: p ? p.name : '?', icon: p ? p.icon : null, connected: !!(p && p.connected && !p.left), left: !p || p.left };
      }),
      scores: this.playerIds.map((id) => ({
        id, total: this.economy.total(id), ...(id === playerId || ended ? { breakdown: this.economy.breakdown(id) } : {}),
      })),
      roundNo: this.tournament ? this.tournament.roundNo : this.contentRound,
      contentRound: this.contentRound,
      shirts: this.shirts.size ? this.visibleShirts(playerId) : {},
      bracket: this.tournament ? this.tournament.bracket() : null,
      introComment: this.introComment,
    };

    if (phase === PHASES.SLOGAN_SUBMISSION && prog) {
      view.slogan = {
        max: config.SLOGAN.maxPerPlayer, maxLength: config.SLOGAN.maxLength, reward: config.SLOGAN.reward, theme: this.sloganTheme,
        count: prog.sloganIds.length, done: prog.doneSlogan,
        mine: prog.sloganIds.map((id) => this.slogans.get(id).text),
        doneIds: this.playerIds.filter((id) => this.progress.get(id).doneSlogan),
      };
    }
    if (phase === PHASES.DRAWING_SUBMISSION && prog) {
      view.drawing = {
        max: config.DRAWING.maxPerPlayer, reward: config.DRAWING.reward, prompt: this.drawPrompt,
        count: prog.drawingIds.length, done: prog.doneDrawing,
        doneIds: this.playerIds.filter((id) => this.progress.get(id).doneDrawing),
      };
    }
    if (phase === PHASES.SHIRT_GENERATION && prog) {
      view.studio = {
        fonts: config.FONTS, ready: prog.ready,
        // Studio prikazuje samo tuđi sadržaj. Server dodatno provjerava setDesign().
        slogans: (() => {
          const options = this.studioOptions.get(playerId);
          const others = (options ? options.slogans : []).map((x) => ({ id: x.id, text: x.text }));
          return others.length ? others : HOUSE_SLOGANS.slice(0, 12).map((text, i) => ({ id: `house${i}`, text }));
        })(),
        drawings: (() => {
          const options = this.studioOptions.get(playerId);
          return (options ? options.drawings : []).map((x) => ({ id: x.id, url: `/d/${this.room.code}/${x.id}.png` }));
        })(),
        readyIds: this.playerIds.filter((id) => this.progress.get(id).ready),
        myShirtIds: [...this.shirts.values()].filter((s) => s.ownerId === playerId).map((s) => s.id),
      };
    }
    const battlePhases = [PHASES.BATTLE_INTRO, PHASES.VOTING, PHASES.TIE_BREAK, PHASES.BATTLE_RESULTS, PHASES.ROUND_RESULTS];
    if (battlePhases.includes(phase)) view.battle = this.battleView(playerId);
    if (ended) {
      view.shirts = this.visibleShirts(playerId);
      view.summary = {
        ...this.summary,
        leaderboard: this.playerIds.map((id) => ({ id, total: this.economy.total(id), breakdown: this.economy.breakdown(id) }))
          .sort((x, y) => y.total - x.total),
        history: this.history,
        drawingCounts: Object.fromEntries(this.playerIds.map((id) => [id, this.progress.get(id).drawingIds.length])),
        sloganCounts: Object.fromEntries(this.playerIds.map((id) => [id, this.progress.get(id).sloganIds.length])),
      };
    }
    return view;
  }
}

module.exports = { Game };
