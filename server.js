'use strict';
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const config = require('./server/config');
const { RoomManager } = require('./server/rooms');
const { registerSocketHandlers } = require('./server/socketHandlers');

function createServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.use(express.static(path.join(__dirname, 'public')));
  // Crteži se služe iz memorije servera; ID crteža je nasumičan, pa link ne može da se pogodi.
  app.get('/d/:code/:id.png', (req, res) => {
    const png = manager.drawingBuffer(req.params.code, req.params.id);
    if (!png) return res.status(404).end();
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' });
    return res.send(png);
  });
  app.get('/health', (req, res) => res.json({ ok: true }));

  const server = http.createServer(app);
  const io = new Server(server, {
    maxHttpBufferSize: config.SOCKET_MAX_BUFFER_BYTES,
    pingInterval: 10000,
    pingTimeout: 15000,
  });

  const manager = new RoomManager({
    // Svakom igraču šaljemo samo ono što on smije vidjeti (viewFor), nikad cijeli objekt sobe.
    onRoomChanged: (room) => {
      for (const p of room.players.values()) {
        if (p.socketId) io.to(p.socketId).emit('state', manager.viewFor(room, p.id));
      }
    },
    onRoomClosed: (socketIds, message) => {
      for (const id of socketIds) io.to(id).emit('room:closed', { message });
    },
    onSessionReplaced: (socketId) => {
      io.to(socketId).emit('session:replaced', { message: 'Otvorio si igru u drugom prozoru.' });
    },
  });

  registerSocketHandlers(io, manager);
  return { app, server, io, manager };
}

if (require.main === module) {
  const { server } = createServer();
  server.listen(config.PORT, () => {
    console.log(`SHIRT HAPPENS radi na http://localhost:${config.PORT}`);
  });
}

module.exports = { createServer };
