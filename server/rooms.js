'use strict';
// Room management + player management.
// Jedini izvor istine o sobama i igračima. Ne zna ništa o Socket.IO – samo javlja promjene preko hookova.

const { randomUUID } = require('crypto');
const config = require('./config');
const { PHASES } = require('./phases');
const { GameError, randomId, randomCode, cleanText, safeEqual } = require('./util');
const { Game } = require('./game');

const normalizeCode = (code) =>
  typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';

class RoomManager {
  /**
   * @param hooks.onRoomChanged(room)            – stanje sobe se promijenilo (pošalji svima)
   * @param hooks.onRoomClosed(socketIds, msg)   – soba se zatvara
   * @param hooks.onSessionReplaced(socketId)    – isti igrač se povezao s drugog socketa
   */
  constructor(hooks = {}) {
    this.hooks = hooks;
    this.rooms = new Map();   // code → room
    this.sockets = new Map(); // socketId → { code, playerId }
    this.cleanupTimer = setInterval(() => this.cleanup(), config.CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref();
  }

  // ---------- Kreiranje i pridruživanje ----------

  createRoom(socketId, payload) {
    this.assertUnbound(socketId);
    const name = this.cleanName(payload.name);
    const icon = this.cleanIcon(payload.icon);

    const room = {
      id: randomUUID(),
      code: this.generateCode(),
      createdAt: Date.now(),
      lastActivity: Date.now(),
      version: 0,
      phase: PHASES.LOBBY,
      hostId: null,
      settings: { rounds: config.DEFAULT_ROUNDS, sloganSeconds: Math.round(config.SLOGAN.durationMs / 1000), drawingSeconds: Math.round(config.DRAWING.durationMs / 1000), studioSeconds: 90 },
      players: new Map(),
      hostTimer: null,
      game: null,
      notice: null, // jednokratna poruka za sve igrače (npr. igra prekinuta)
      noticeSeq: 0,
    };
    this.rooms.set(room.code, room);

    const player = this.addPlayer(room, socketId, name, icon);
    room.hostId = player.id;
    this.emitChange(room);
    return { code: room.code, playerId: player.id, token: player.token };
  }

  joinRoom(socketId, payload) {
    this.assertUnbound(socketId);
    const room = this.getRoom(payload.code);
    if (room.phase !== PHASES.LOBBY) {
      throw new GameError('GAME_STARTED', 'Igra u ovoj sobi je već počela.');
    }
    if (this.activePlayers(room).length >= config.MAX_PLAYERS) {
      throw new GameError('ROOM_FULL', `Soba je puna (najviše ${config.MAX_PLAYERS} igrača).`);
    }
    const name = this.cleanName(payload.name);
    const icon = this.cleanIcon(payload.icon);
    const lowered = name.toLocaleLowerCase();
    for (const p of this.activePlayers(room)) {
      if (p.name.toLocaleLowerCase() === lowered) {
        throw new GameError('NAME_TAKEN', 'Neko u sobi već koristi to ime. Izaberi drugo.');
      }
          }

    const player = this.addPlayer(room, socketId, name, icon);
    this.emitChange(room);
    return { code: room.code, playerId: player.id, token: player.token };
  }

  /** Ponovno povezivanje (refresh stranice, pad mreže). Token je tajna poznata samo tom igraču. */
  resume(socketId, payload) {
    this.assertUnbound(socketId);
    const room = this.rooms.get(normalizeCode(payload.code));
    if (!room) throw new GameError('ROOM_NOT_FOUND', 'Ta soba više ne postoji.');

    const player = room.players.get(payload.playerId);
    if (!player || player.left || !safeEqual(player.token, payload.token)) {
      throw new GameError('SESSION_INVALID', 'Tvoja sesija u ovoj sobi više nije važeća.');
    }

    if (player.socketId && player.socketId !== socketId) {
      const oldSocketId = player.socketId;
      this.sockets.delete(oldSocketId);
      if (this.hooks.onSessionReplaced) this.hooks.onSessionReplaced(oldSocketId);
    }
    this.bindSocket(room, player, socketId);
    if (room.hostId === player.id) this.clearHostTimer(room);
    if (room.game) room.game.onConnectionChange();
    this.emitChange(room);
    return { code: room.code, playerId: player.id };
  }

  roomInfo(code) {
    const room = this.getRoom(code);
    return {
      code: room.code,
      started: room.phase !== PHASES.LOBBY,
      full: this.activePlayers(room).length >= config.MAX_PLAYERS,
      takenIcons: this.activePlayers(room).map((p) => p.icon),
    };
  }

  // ---------- Radnje igrača u lobbyju ----------

  leave(socketId) {
    const { room, player } = this.context(socketId);
    this.sockets.delete(socketId);
    player.socketId = null;
    if (room.phase === PHASES.LOBBY) {
      this.removePlayer(room, player.id);
    } else {
      // Tokom igre igrač ostaje u historiji borbi/ekonomiji, ali se više ne može vratiti.
      player.left = true;
      player.connected = false;
      player.token = null;
      if (room.hostId === player.id) this.transferHost(room);
      if (room.game) room.game.onConnectionChange();
      this.emitChange(room);
    }
    return {};
  }

  setRounds(socketId, payload) {
    const { room } = this.hostContext(socketId);
    const rounds = Number(payload.rounds);
    if (!config.ROUNDS_OPTIONS.includes(rounds)) {
      throw new GameError('INVALID_ROUNDS', 'Turnir može imati 2 ili 4 glavne runde.');
    }
    room.settings.rounds = rounds;
    this.emitChange(room);
    return {};
  }

  setDurations(socketId, payload) {
    const { room } = this.hostContext(socketId);
    const sloganSeconds = Number(payload.sloganSeconds);
    const drawingSeconds = Number(payload.drawingSeconds);
    const studioSeconds = Number(payload.studioSeconds ?? room.settings.studioSeconds ?? 90);
    if (![sloganSeconds, drawingSeconds, studioSeconds].every((n) => Number.isInteger(n) && n >= 15 && n <= 600)) {
      throw new GameError('INVALID_DURATION', 'Trajanje mora biti cijeli broj između 15 i 600 sekundi.');
    }
    room.settings.sloganSeconds = sloganSeconds;
    room.settings.drawingSeconds = drawingSeconds;
    room.settings.studioSeconds = studioSeconds;
    this.emitChange(room);
    return {};
  }

  /** Host pokreće igru: server provjerava pravila i kreira Game (state machine) za sobu. */
  startGame(socketId) {
    const { room } = this.hostContext(socketId);
    const blocker = this.startBlocker(room);
    if (blocker) throw new GameError('NOT_ENOUGH_PLAYERS', blocker);
    room.game = new Game(room, {
      onChange: () => this.emitChange(room),
      onAbort: (message) => this.resetToLobby(room, message),
    });
    room.game.start();
    return {};
  }

  /** Radnje igrača unutar igre; Game provjerava fazu, članstvo i validnost podataka. */
  gameAction(socketId, fn) {
    const { room, player } = this.context(socketId);
    if (!room.game) throw new GameError('NOT_IN_GAME', 'Igra još nije počela.');
    return fn(room.game, player.id) || {};
  }

  /** PLAY AGAIN: host vraća sobu u lobby nakon završetka igre. */
  returnToLobby(socketId) {
    const { room, player } = this.context(socketId);
    if (room.hostId !== player.id) throw new GameError('NOT_HOST', 'Samo host to može uraditi.');
    if (room.phase !== PHASES.GAME_RESULTS) throw new GameError('WRONG_PHASE', 'Igra još traje.');
    this.resetToLobby(room, null);
    return {};
  }

  /** Host prekida igru u toku i vraća sve u lobby. */
  abortGame(socketId) {
    const { room, player } = this.context(socketId);
    if (room.hostId !== player.id) throw new GameError('NOT_HOST', 'Samo host to može uraditi.');
    if (room.phase === PHASES.LOBBY) throw new GameError('WRONG_PHASE', 'Igra nije počela.');
    this.resetToLobby(room, 'Host je prekinuo igru. Vraćam vas u lobby.');
    return {};
  }

  /** Briše podatke igre (turnir, novac, majice), ali čuva sobu i igrače. */
  resetToLobby(room, notice) {
    if (room.game) room.game.dispose();
    room.game = null;
    room.phase = PHASES.LOBBY;
    for (const p of [...room.players.values()]) {
      if (p.left) room.players.delete(p.id);
      else if (!p.connected && !p.removeTimer) {
        p.removeTimer = setTimeout(() => this.removePlayer(room, p.id), config.LOBBY_REMOVE_GRACE_MS);
        p.removeTimer.unref();
      }
    }
    if (this.activePlayers(room).length === 0) return this.closeRoom(room, null);
    const host = room.players.get(room.hostId);
    if (!host) this.transferHost(room);
    if (notice) room.notice = { id: ++room.noticeSeq, text: notice };
    return this.emitChange(room);
  }

  drawingBuffer(code, drawingId) {
    const room = this.rooms.get(normalizeCode(code));
    return room && room.game ? room.game.drawingPng(drawingId) : null;
  }

  // ---------- Prekid veze ----------

  handleDisconnect(socketId) {
    const binding = this.sockets.get(socketId);
    if (!binding) return;
    this.sockets.delete(socketId);

    const room = this.rooms.get(binding.code);
    const player = room && room.players.get(binding.playerId);
    if (!player || player.socketId !== socketId) return; // već preuzeto novim socketom

    player.socketId = null;
    player.connected = false;
    player.disconnectedAt = Date.now();

    if (room.phase === PHASES.LOBBY) {
      // U lobbyju se prekinuti igrač nakon tolerancije uklanja da ne drži mjesto i ikonu.
      player.removeTimer = setTimeout(() => this.removePlayer(room, player.id), config.LOBBY_REMOVE_GRACE_MS);
      player.removeTimer.unref();
    }
    if (room.hostId === player.id) this.scheduleHostTransfer(room);
    if (room.game) room.game.onConnectionChange();
    this.emitChange(room);
  }

  // ---------- Pogled na stanje (šta klijent smije vidjeti) ----------

  viewFor(room, playerId) {
    const players = this.activePlayers(room).map((p) => ({
      id: p.id,
      name: p.name,
      icon: p.icon,
      connected: p.connected,
      isHost: p.id === room.hostId,
      money: room.game ? room.game.economy.total(p.id) : 0,
    }));
    const blocker = this.startBlocker(room);
    return {
      code: room.code,
      phase: room.phase,
      version: room.version,
      hostId: room.hostId,
      settings: { ...room.settings },
      minPlayers: config.MIN_PLAYERS,
      maxPlayers: config.MAX_PLAYERS,
      players,
      connectedCount: players.filter((p) => p.connected).length,
      canStart: room.phase === PHASES.LOBBY && !blocker,
      startBlocker: blocker,
      you: playerId,
      serverTime: Date.now(),
      notice: room.notice,
      game: room.game ? room.game.viewFor(playerId) : null,
    };
  }

  startBlocker(room) {
    const connected = this.activePlayers(room).filter((p) => p.connected).length;
    if (connected < config.MIN_PLAYERS) {
      return `Potrebna su najmanje ${config.MIN_PLAYERS} povezana igrača (trenutno ${connected}).`;
    }
    return null;
  }

  // ---------- Interno ----------

  activePlayers(room) {
    return [...room.players.values()].filter((p) => !p.left);
  }

  getRoom(code) {
    const room = this.rooms.get(normalizeCode(code));
    if (!room) throw new GameError('ROOM_NOT_FOUND', 'Soba s tim kodom ne postoji. Provjeri kod.');
    return room;
  }

  context(socketId) {
    const binding = this.sockets.get(socketId);
    const room = binding && this.rooms.get(binding.code);
    const player = room && room.players.get(binding.playerId);
    if (!player) throw new GameError('NOT_IN_ROOM', 'Nisi u nijednoj sobi.');
    return { room, player };
  }

  hostContext(socketId) {
    const ctx = this.context(socketId);
    if (ctx.room.hostId !== ctx.player.id) throw new GameError('NOT_HOST', 'Samo host to može uraditi.');
    if (ctx.room.phase !== PHASES.LOBBY) throw new GameError('WRONG_PHASE', 'Ovo je moguće samo u lobbyju.');
    return ctx;
  }

  assertUnbound(socketId) {
    if (this.sockets.has(socketId)) {
      throw new GameError('ALREADY_IN_ROOM', 'Već si u sobi. Prvo je napusti.');
    }
  }

  cleanName(raw) {
    const name = cleanText(raw, config.NAME_MAX_LENGTH);
    if (!name) throw new GameError('INVALID_NAME', 'Upiši ime (najviše ' + config.NAME_MAX_LENGTH + ' znakova).');
    return name;
  }

  cleanIcon(icon) {
    if (!config.ICON_IDS.includes(icon)) throw new GameError('INVALID_ICON', 'Izaberi jednu od ponuđenih ikona.');
    return icon;
  }

  generateCode() {
    for (let i = 0; i < 50; i++) {
      const code = randomCode(config.ROOM_CODE_LENGTH, config.ROOM_CODE_ALPHABET);
      if (!this.rooms.has(code)) return code;
    }
    throw new GameError('SERVER_BUSY', 'Server je trenutno zauzet. Pokušaj ponovo.');
  }

  addPlayer(room, socketId, name, icon) {
    const player = {
      id: randomId(8),
      token: randomId(16),
      name,
      icon,
      socketId: null,
      connected: false,
      left: false,
      joinedAt: Date.now(),
      disconnectedAt: null,
      removeTimer: null,
    };
    room.players.set(player.id, player);
    this.bindSocket(room, player, socketId);
    return player;
  }

  bindSocket(room, player, socketId) {
    if (player.removeTimer) clearTimeout(player.removeTimer);
    player.removeTimer = null;
    player.socketId = socketId;
    player.connected = true;
    player.disconnectedAt = null;
    this.sockets.set(socketId, { code: room.code, playerId: player.id });
  }

  removePlayer(room, playerId) {
    const player = room.players.get(playerId);
    if (!player) return;
    if (player.removeTimer) clearTimeout(player.removeTimer);
    if (player.socketId) this.sockets.delete(player.socketId);
    room.players.delete(playerId);

    if (this.activePlayers(room).length === 0) {
      this.closeRoom(room, null);
      return;
    }
    if (room.hostId === playerId) this.transferHost(room);
    this.emitChange(room);
  }

  scheduleHostTransfer(room) {
    this.clearHostTimer(room);
    room.hostTimer = setTimeout(() => {
      room.hostTimer = null;
      const host = room.players.get(room.hostId);
      if (host && host.connected) return;
      if (this.transferHost(room)) this.emitChange(room);
    }, config.HOST_GRACE_MS);
    room.hostTimer.unref();
  }

  clearHostTimer(room) {
    if (room.hostTimer) clearTimeout(room.hostTimer);
    room.hostTimer = null;
  }

  /** Prenosi host ulogu na najranije pridruženog povezanog igrača. Vraća true ako je host promijenjen. */
  transferHost(room) {
    this.clearHostTimer(room);
    const candidates = this.activePlayers(room)
      .filter((p) => p.id !== room.hostId)
      .sort((a, b) => a.joinedAt - b.joinedAt);
    const next = candidates.find((p) => p.connected) || candidates[0];
    if (!next) return false;
    room.hostId = next.id;
    return true;
  }

  emitChange(room) {
    room.version += 1;
    room.lastActivity = Date.now();
    if (this.hooks.onRoomChanged) this.hooks.onRoomChanged(room);
  }

  closeRoom(room, message) {
    this.clearHostTimer(room);
    if (room.game) room.game.dispose();
    const socketIds = [];
    for (const p of room.players.values()) {
      if (p.removeTimer) clearTimeout(p.removeTimer);
      if (p.socketId) {
        socketIds.push(p.socketId);
        this.sockets.delete(p.socketId);
      }
    }
    this.rooms.delete(room.code);
    if (message && this.hooks.onRoomClosed) this.hooks.onRoomClosed(socketIds, message);
  }

  /** Briše napuštene sobe. */
  cleanup() {
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      const anyConnected = this.activePlayers(room).some((p) => p.connected);
      const idleFor = now - room.lastActivity;
      if (!anyConnected && idleFor > config.EMPTY_ROOM_TTL_MS) {
        this.closeRoom(room, 'Soba je zatvorena jer su svi igrači otišli.');
      } else if (idleFor > config.IDLE_ROOM_TTL_MS) {
        this.closeRoom(room, 'Soba je zatvorena zbog neaktivnosti.');
      }
    }
  }

  shutdown() {
    clearInterval(this.cleanupTimer);
    for (const room of [...this.rooms.values()]) this.closeRoom(room, null);
  }
}

module.exports = { RoomManager, normalizeCode };
