'use strict';
// Socket event handling: samo prima događaje, primjenjuje rate limit i delegira logici u module.

const config = require('./config');
const { GameError, RateLimiter } = require('./util');

function registerSocketHandlers(io, manager) {
  const limiter = new RateLimiter({ max: config.RATE_LIMIT_MAX, windowMs: config.RATE_LIMIT_WINDOW_MS });

  io.on('connection', (socket) => {
    /** Svaki događaj: rate limit → validacija oblika paketa → handler → ack {ok,...} ili {ok:false,error}. */
    const on = (event, handler) => {
      socket.on(event, (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        if (!limiter.allow(socket.id)) {
          return reply({ ok: false, error: { code: 'RATE_LIMITED', message: 'Prebrzo šalješ zahtjeve. Pričekaj trenutak.' } });
        }
        try {
          const data = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
          reply({ ok: true, ...(handler(data) || {}) });
        } catch (err) {
          if (err instanceof GameError) {
            reply({ ok: false, error: { code: err.code, message: err.message } });
          } else {
            console.error('[socket]', event, err);
            reply({ ok: false, error: { code: 'SERVER_ERROR', message: 'Greška na serveru. Pokušaj ponovo.' } });
          }
        }
      });
    };

    on('room:info', (d) => manager.roomInfo(d.code));
    on('room:create', (d) => manager.createRoom(socket.id, d));
    on('room:join', (d) => manager.joinRoom(socket.id, d));
    on('session:resume', (d) => manager.resume(socket.id, d));
    on('room:leave', () => manager.leave(socket.id));
    on('room:setRounds', (d) => manager.setRounds(socket.id, d));
    on('room:setDurations', (d) => manager.setDurations(socket.id, d));
    on('game:start', () => manager.startGame(socket.id));
    on('game:lobby', () => manager.returnToLobby(socket.id));
    on('game:abort', () => manager.abortGame(socket.id));
    on('slogan:submit', (d) => manager.gameAction(socket.id, (g, pid) => g.submitSlogan(pid, d)));
    on('slogan:done', () => manager.gameAction(socket.id, (g, pid) => g.finishSlogans(pid)));
    on('drawing:submit', (d) => manager.gameAction(socket.id, (g, pid) => g.submitDrawing(pid, d)));
    on('drawing:done', () => manager.gameAction(socket.id, (g, pid) => g.finishDrawings(pid)));
    on('shirt:design', (d) => manager.gameAction(socket.id, (g, pid) => g.setDesign(pid, d)));
    on('shirt:font', (d) => manager.gameAction(socket.id, (g, pid) => g.setFont(pid, d)));
    on('studio:ready', () => manager.gameAction(socket.id, (g, pid) => g.studioReady(pid)));
    on('battle:vote', (d) => manager.gameAction(socket.id, (g, pid) => g.vote(pid, d)));

    socket.on('disconnect', () => {
      manager.handleDisconnect(socket.id);
      limiter.forget(socket.id);
    });
  });
}

module.exports = { registerSocketHandlers };
