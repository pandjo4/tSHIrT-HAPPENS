'use strict';
/**
 * DRAW RATIO – autoritativni server.
 * HTTP (statički fajlovi) + WebSocket (igra) na istom portu (3000).
 * Server drži SVE: riječi, omjere, vrijeme, guessove i bodove.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const WORDS = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'words.json'), 'utf8'));

const CFG = {
  COUNTDOWN_MS: 3500,
  SUBMIT_GRACE_MS: 6000,
  GUESS_MS: 45000,
  REVEAL_MS: 11000,
  RECONNECT_GRACE_MS: 60000,
  HOST_HANDOVER_MS: 15000,
  MIN_DOM: 60,
  MAX_DOM: 90,
  WORD_PTS: 100,      // tačna dominantna riječ
  RATIO_MAX: 200,     // maksimalni bonus za tačan postotak
  RATIO_STEP: 14,     // gubitak bonusa po 1 postotnom bodu razlike
  DRAWER_PTS: 50,     // crtač dobija po tačnom pogotku riječi
  DRAW_TIMES: [60, 120, 300],
  MAX_IMAGE_CHARS: 2500000,
};

/* ---------- random (crypto, server-side) ---------- */
const rnd = (n) => crypto.randomInt(n);
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/* ---------- static server ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.wav': 'audio/wav',
};
/* audio: Range podrška (Safari/iOS je traži za <audio>) – ostali fajlovi idu starim putem */
const AUDIO_EXT = new Set(['.mp3', '.ogg', '.m4a', '.wav']);
function serveAudio(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    const type = MIME[path.extname(file)], size = st.size;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    let start = 0, end = size - 1, code = 200;
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], size - 1); } else { start = Math.max(0, size - +m[2]); }
      if (start > end || start >= size) { res.writeHead(416, { 'Content-Range': 'bytes */' + size }); return res.end(); }
      code = 206;
    }
    const h = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'no-cache' };
    if (code === 206) h['Content-Range'] = `bytes ${start}-${end}/${size}`;
    res.writeHead(code, h);
    if (req.method === 'HEAD') return res.end();
    const rs = fs.createReadStream(file, { start, end });
    rs.on('error', () => res.destroy());
    res.on('close', () => rs.destroy());
    rs.pipe(res);
  });
}
const server = http.createServer((req, res) => {
  // Render koristi ovaj endpoint za provjeru da li je servis živ.
  if (req.url === '/healthz' || req.url === '/healthz/') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end('ok');
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    return res.end('Method not allowed');
  }
  let requestPath;
  try { requestPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { res.writeHead(400); return res.end('Bad request'); }
  if (requestPath === '/') requestPath = '/index.html';

  // Provjera granice direktorija mora uključiti separator; samo startsWith(PUBLIC_DIR)
  // bi propustio putanju poput "public-evil" na nekim rasporedima direktorija.
  const file = path.resolve(PUBLIC_DIR, '.' + requestPath);
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403); return res.end('Forbidden');
  }
  if (AUDIO_EXT.has(path.extname(file))) return serveAudio(req, res, file);
  fs.stat(file, (statErr, stat) => {
    if (statErr || !stat.isFile()) { res.writeHead(404); return res.end('Not found'); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      const ext = path.extname(file);
      const cache = ext === '.html' ? 'no-cache' : 'public, max-age=3600';
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': cache,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      });
      if (req.method === 'HEAD') return res.end();
      res.end(data);
    });
  });
});

/* ---------- stanje ---------- */
const rooms = new Map();    // code -> room
const sessions = new Map(); // token -> { room, id }

function genCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let c = '';
    for (let i = 0; i < 5; i++) c += A[rnd(A.length)];
    if (!rooms.has(c)) return c;
  }
}
function cleanName(raw) {
  return String(raw ?? '').normalize('NFKC').replace(/[\u0000-\u001f\u007f<>&"'`\\]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 16).trim();
}
function uniqueName(room, name) {
  const taken = new Set([...room.players.values()].map((p) => p.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let i = 2; i < 100; i++) {
    const suf = ' ' + i;
    const c = name.slice(0, 16 - suf.length) + suf;
    if (!taken.has(c.toLowerCase())) return c;
  }
  return name + rnd(1000);
}
function newRoom() {
  const room = {
    code: genCode(), hostId: null, players: new Map(),
    settings: { maxPlayers: 5, drawTime: 120, rounds: 3 },
    phase: 'LOBBY', round: 0, timer: null, endsAt: 0, phaseMs: 0,
    drawings: [], cur: -1, gallery: [], usedWords: new Set(), nextId: 1,
  };
  rooms.set(room.code, room);
  return room;
}
function addPlayer(room, name, ws) {
  const p = {
    id: 'p' + room.nextId++, token: crypto.randomBytes(16).toString('hex'),
    name: uniqueName(room, name), ws, connected: true, score: 0,
    task: null, image: null, submitted: false, graceTimer: null, hostTimer: null,
  };
  room.players.set(p.id, p);
  sessions.set(p.token, { room, id: p.id });
  if (!room.hostId) room.hostId = p.id;
  return p;
}

/* ---------- slanje ---------- */
function send(ws, obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function err(ws, message) { send(ws, { type: 'error', message }); }

function view(room, p) {
  const v = {
    type: 'state', code: room.code, you: p.id, hostId: room.hostId, phase: room.phase,
    settings: room.settings, round: room.round, totalRounds: room.settings.rounds,
    serverNow: Date.now(), endsAt: room.endsAt, phaseMs: room.phaseMs,
    players: [...room.players.values()].map((q) => ({
      id: q.id, name: q.name, connected: q.connected, score: q.score, submitted: q.submitted,
    })),
  };
  if ((room.phase === 'DRAWING' || room.phase === 'SUBMITTING') && p.task) {
    v.task = { domIdx: p.task.domIdx, words: p.task.words };   // samo VLASTITI zadatak
  }
  const d = room.drawings[room.cur];
  if ((room.phase === 'GUESSING' || room.phase === 'REVEAL') && d) {
    v.drawing = { id: d.id, index: room.cur + 1, total: room.drawings.length, authorId: d.authorId, authorName: d.authorName };
    if (room.phase === 'GUESSING') {
      const done = [];
      for (const [id, g] of d.guesses) if (g.done) done.push(id);
      v.answered = done;
      if (p.id === d.authorId) v.guess = { author: true };
      else {
        const g = d.guesses.get(p.id);
        if (g) {
          const opts = g.order.map((i) => ({ text: d.task.words[i].word, category: d.task.words[i].category }));
          const other = g.wordIdx === null ? null : d.task.words[1 - g.wordIdx].word;
          v.guess = {
            stage: g.wordIdx === null ? 'word' : (g.done ? 'wait' : 'ratio'),
            options: opts,
            chosen: g.wordIdx === null ? null : d.task.words[g.wordIdx].word,
            other,
          };
        }
      }
    } else v.reveal = d.result;
  }
  if (room.phase === 'GAME_OVER') {
    v.gallery = room.gallery.map((g) => ({
      id: g.id, round: g.round, authorName: g.authorName, words: g.task.words, domIdx: g.task.domIdx,
    }));
  }
  return v;
}
function broadcast(room) {
  for (const p of room.players.values()) if (p.connected) send(p.ws, view(room, p));
}
function sendImage(ws, d) { send(ws, { type: 'image', id: d.id, data: d.image }); }
function broadcastImage(room, d) { for (const p of room.players.values()) if (p.connected) sendImage(p.ws, d); }

/* ---------- timeri ---------- */
function setTimer(room, ms, fn) {
  clearTimeout(room.timer);
  room.endsAt = Date.now() + ms; room.phaseMs = ms;
  room.timer = setTimeout(() => { room.timer = null; try { fn(); } catch (e) { console.error(e); } }, ms);
}
function clearRoomTimer(room) { clearTimeout(room.timer); room.timer = null; }

/* ---------- zadaci (riječi + omjer) ---------- */
function pickTask(room) {
  let pool = WORDS.filter((w) => !room.usedWords.has(w.word));
  if (pool.length < 30) { room.usedWords.clear(); pool = WORDS.slice(); }
  const a = pool[rnd(pool.length)];
  let pool2 = pool.filter((w) => w.category !== a.category);
  if (!pool2.length) pool2 = pool.filter((w) => w.word !== a.word);
  const b = pool2[rnd(pool2.length)];
  room.usedWords.add(a.word); room.usedWords.add(b.word);
  const dom = CFG.MIN_DOM + rnd(CFG.MAX_DOM - CFG.MIN_DOM + 1);   // cijeli broj 60..90
  const domIdx = rnd(2);                                          // koja je riječ dominantna
  const words = [a, b].map((w, i) => ({ word: w.word, category: w.category, pct: i === domIdx ? dom : 100 - dom }));
  return { words, domIdx, dom };
}

/* ---------- state machine ---------- */
// LOBBY -> COUNTDOWN -> DRAWING -> SUBMITTING -> GUESSING <-> REVEAL -> (COUNTDOWN | GAME_OVER) -> LOBBY
// GUESSING: svaki igrač ima vlastiti stage: word -> ratio -> wait
function connected(room) { return [...room.players.values()].filter((p) => p.connected); }

function startGame(room) {
  for (const p of room.players.values()) p.score = 0;
  room.round = 0; room.drawings = []; room.gallery = []; room.usedWords.clear();
  startRound(room);
}
function startRound(room) {
  room.round++;
  for (const p of room.players.values()) { p.task = pickTask(room); p.image = null; p.submitted = false; }
  room.phase = 'COUNTDOWN';
  setTimer(room, CFG.COUNTDOWN_MS, () => beginDrawing(room));
  broadcast(room);
}
function beginDrawing(room) {
  room.phase = 'DRAWING';
  setTimer(room, room.settings.drawTime * 1000, () => endDrawing(room));
  broadcast(room);
}
function endDrawing(room) {
  room.phase = 'SUBMITTING';
  setTimer(room, CFG.SUBMIT_GRACE_MS, () => startGuessing(room));
  broadcast(room);
  checkAllSubmitted(room);
}
function checkAllSubmitted(room) {
  if (room.phase !== 'DRAWING' && room.phase !== 'SUBMITTING') return;
  const active = connected(room);
  if (active.length && active.every((p) => p.submitted)) startGuessing(room);
}
function startGuessing(room) {
  clearRoomTimer(room);
  const list = shuffle([...room.players.values()]);   // nasumičan redoslijed crteža
  room.drawings = list.filter((p) => p.task && p.image).map((p) => ({
    id: `r${room.round}-${p.id}`, round: room.round, authorId: p.id, authorName: p.name,
    task: p.task, image: p.image, guesses: new Map(), result: null,
  }));
  room.gallery.push(...room.drawings);
  room.cur = -1;
  nextDrawing(room);
}
function nextDrawing(room) {
  room.cur++;
  const d = room.drawings[room.cur];
  if (!d) return endRound(room);
  const guessers = [...room.players.values()].filter((p) => p.id !== d.authorId);
  if (!guessers.length) return nextDrawing(room);
  for (const g of guessers) d.guesses.set(g.id, { order: shuffle([0, 1]), wordIdx: null, ratio: null, done: false });
  room.phase = 'GUESSING';
  setTimer(room, CFG.GUESS_MS, () => reveal(room));
  broadcastImage(room, d);
  broadcast(room);
  checkGuessDone(room);
}
function checkGuessDone(room) {
  if (room.phase !== 'GUESSING') return;
  const d = room.drawings[room.cur];
  const need = connected(room).filter((p) => p.id !== d.authorId);
  if (need.every((p) => { const g = d.guesses.get(p.id); return !g || g.done; })) reveal(room);
}
function scoreGuess(g, task) {
  const correctWord = g.wordIdx === task.domIdx;
  let wordPts = 0, ratioPts = 0, diff = null;
  if (g.wordIdx !== null && correctWord) {
    wordPts = CFG.WORD_PTS;
    if (g.ratio !== null) {
      diff = Math.abs(g.ratio - task.dom);
      ratioPts = Math.max(0, CFG.RATIO_MAX - diff * CFG.RATIO_STEP);
    }
  }
  return { correctWord, wordPts, ratioPts, diff };
}
function reveal(room) {
  if (room.phase !== 'GUESSING') return;
  const d = room.drawings[room.cur];
  const results = [];
  let correctCount = 0;
  for (const [id, g] of d.guesses) {
    const p = room.players.get(id);
    if (!p) continue;
    const s = scoreGuess(g, d.task);
    if (s.correctWord) correctCount++;
    const total = s.wordPts + s.ratioPts;
    p.score += total;
    results.push({
      id, name: p.name, answered: g.wordIdx !== null,
      chosen: g.wordIdx === null ? null : d.task.words[g.wordIdx].word,
      wordCorrect: g.wordIdx === null ? null : s.correctWord,
      ratio: g.ratio, diff: s.diff, wordPts: s.wordPts, ratioPts: s.ratioPts, total,
    });
  }
  const drawerBonus = correctCount * CFG.DRAWER_PTS;
  const author = room.players.get(d.authorId);
  if (author) author.score += drawerBonus;
  d.result = {
    id: d.id, authorId: d.authorId, authorName: d.authorName, words: d.task.words, domIdx: d.task.domIdx,
    results, drawerBonus,
  };
  room.phase = 'REVEAL';
  setTimer(room, CFG.REVEAL_MS, () => nextDrawing(room));
  broadcast(room);
}
function endRound(room) {
  if (room.round >= room.settings.rounds) return gameOver(room);
  startRound(room);
}
function gameOver(room) {
  clearRoomTimer(room);
  room.phase = 'GAME_OVER'; room.endsAt = 0; room.phaseMs = 0;
  broadcast(room);
  for (const p of room.players.values()) if (p.connected) for (const g of room.gallery) sendImage(p.ws, g);
}
function backToLobby(room) {
  clearRoomTimer(room);
  for (const p of [...room.players.values()]) if (!p.connected) dropPlayer(room, p, true);
  for (const p of room.players.values()) { p.score = 0; p.task = null; p.image = null; p.submitted = false; }
  room.phase = 'LOBBY'; room.round = 0; room.drawings = []; room.gallery = []; room.cur = -1; room.endsAt = 0; room.phaseMs = 0;
  broadcast(room);
}

/* ---------- igrači: izlazak / prekid veze / reconnect ---------- */
function reassignHost(room) {
  const next = connected(room)[0] || [...room.players.values()][0];
  room.hostId = next ? next.id : null;
}
function dropPlayer(room, p, silent) {
  clearTimeout(p.graceTimer); clearTimeout(p.hostTimer);
  room.players.delete(p.id);
  sessions.delete(p.token);
  if (!room.players.size) { clearRoomTimer(room); rooms.delete(room.code); return; }
  if (room.hostId === p.id) reassignHost(room);
  if (silent) return;
  if (room.phase !== 'LOBBY' && room.phase !== 'GAME_OVER' && room.players.size < 2) return gameOver(room);
  broadcast(room);
  checkAllSubmitted(room);
  checkGuessDone(room);
}
function onDisconnect(room, p) {
  p.connected = false; p.ws = null;
  clearTimeout(p.graceTimer); clearTimeout(p.hostTimer);
  p.graceTimer = setTimeout(() => dropPlayer(room, p), CFG.RECONNECT_GRACE_MS);
  if (room.hostId === p.id) {
    p.hostTimer = setTimeout(() => {
      if (!p.connected && room.hostId === p.id) { reassignHost(room); broadcast(room); }
    }, CFG.HOST_HANDOVER_MS);
  }
  broadcast(room);
  checkAllSubmitted(room);
  checkGuessDone(room);
}
function attach(room, p, ws) {
  if (p.ws && p.ws !== ws) { p.ws.ctx = null; try { p.ws.close(4000, 'replaced'); } catch { /* ignore */ } }
  clearTimeout(p.graceTimer); clearTimeout(p.hostTimer);
  p.ws = ws; p.connected = true; ws.ctx = { room, player: p };
  send(ws, { type: 'welcome', token: p.token, id: p.id, code: room.code });
  const d = room.drawings[room.cur];
  if ((room.phase === 'GUESSING' || room.phase === 'REVEAL') && d) sendImage(ws, d);
  if (room.phase === 'GAME_OVER') for (const g of room.gallery) sendImage(ws, g);
  broadcast(room);
}

/* ---------- poruke klijenta ---------- */
function handle(ws, m) {
  if (!m || typeof m.type !== 'string') return;
  const t = m.type;

  if (t === 'create' || t === 'join') {
    if (ws.ctx) return err(ws, 'Već si u roomu.');
    const name = cleanName(m.name);
    if (!name) return err(ws, 'Upiši nadimak (1–16 znakova).');
    let room;
    if (t === 'create') room = newRoom();
    else {
      room = rooms.get(String(m.code || '').toUpperCase().trim());
      if (!room) return err(ws, 'Room s tim kodom ne postoji.');
      if (room.phase !== 'LOBBY') return err(ws, 'Igra je već počela.');
      if (room.players.size >= room.settings.maxPlayers) return err(ws, 'Room je pun.');
    }
    const p = addPlayer(room, name, ws);
    attach(room, p, ws);
    return;
  }
  if (t === 'resume') {
    const s = sessions.get(String(m.token || ''));
    const p = s && s.room.players.get(s.id);
    if (!p) return send(ws, { type: 'resumeFail' });
    return attach(s.room, p, ws);
  }
  if (t === 'ping') return send(ws, { type: 'pong' });

  const ctx = ws.ctx;
  if (!ctx) return;
  const { room, player: p } = ctx;
  const host = room.hostId === p.id;

  switch (t) {
    case 'settings': {
      if (!host || room.phase !== 'LOBBY') return;
      const s = room.settings;
      const mp = Number(m.maxPlayers), dt = Number(m.drawTime), rd = Number(m.rounds);
      if (Number.isInteger(mp) && mp >= 2 && mp <= 5 && mp >= room.players.size) s.maxPlayers = mp;
      if (CFG.DRAW_TIMES.includes(dt)) s.drawTime = dt;
      if (Number.isInteger(rd) && rd >= 1 && rd <= 10) s.rounds = rd;
      return broadcast(room);
    }
    case 'start':
      if (!host || room.phase !== 'LOBBY') return;
      if (connected(room).length < 2) return err(ws, 'Trebaju ti barem 2 igrača.');
      for (const q of [...room.players.values()]) if (!q.connected) dropPlayer(room, q, true);
      return startGame(room);
    case 'submit': {
      if ((room.phase !== 'DRAWING' && room.phase !== 'SUBMITTING') || p.submitted) return;
      const img = typeof m.image === 'string' ? m.image : '';
      // Prihvati samo stvarni base64 sadržaj podržanih raster formata.
      // Provjera cijelog stringa sprečava ubacivanje HTML-a kroz img src atribut.
      const validImage = /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(img);
      if (!validImage || img.length > CFG.MAX_IMAGE_CHARS) return err(ws, 'Neispravna slika.');
      p.image = img; p.submitted = true;
      broadcast(room);
      return checkAllSubmitted(room);
    }
    case 'guessWord': {
      if (room.phase !== 'GUESSING') return;
      const d = room.drawings[room.cur];
      const g = d && d.guesses.get(p.id);
      const i = Number(m.index);
      if (!g || g.wordIdx !== null || (i !== 0 && i !== 1)) return;   // odgovor se ne može mijenjati
      g.wordIdx = g.order[i];
      return broadcast(room);
    }
    case 'guessRatio': {
      if (room.phase !== 'GUESSING') return;
      const d = room.drawings[room.cur];
      const g = d && d.guesses.get(p.id);
      const v = Number(m.value);
      if (!g || g.wordIdx === null || g.done || !Number.isInteger(v) || v < CFG.MIN_DOM || v > CFG.MAX_DOM) return;
      g.ratio = v; g.done = true;
      broadcast(room);
      return checkGuessDone(room);
    }
    case 'skip':
      if (host && room.phase === 'REVEAL') { clearRoomTimer(room); nextDrawing(room); }
      return;
    case 'lobby':
      if (host && room.phase === 'GAME_OVER') backToLobby(room);
      return;
    case 'leave':
      ws.ctx = null;
      dropPlayer(room, p);
      return send(ws, { type: 'left' });
    default:
  }
}

/* ---------- WebSocket ---------- */
const wss = new WebSocketServer({ server, maxPayload: 3 * 1024 * 1024 });
wss.on('connection', (ws) => {
  ws.isAlive = true; ws.ctx = null; ws.msgCount = 0;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw) => {
    if (++ws.msgCount > 80) return;     // jednostavan rate-limit (reset svake sekunde)
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    try { handle(ws, m); } catch (e) { console.error('handler error', e); }
  });
  ws.on('close', () => {
    const c = ws.ctx;
    if (c && c.player.ws === ws) onDisconnect(c.room, c.player);
  });
  ws.on('error', () => {});
});
setInterval(() => { for (const ws of wss.clients) ws.msgCount = 0; }, 1000);
// keep-alive (Cloudflare Tunnel zatvara neaktivne konekcije) + čišćenje mrtvih socketa
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; try { ws.ping(); } catch { /* ignore */ }
  }
}, 25000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`DRAW RATIO sluša na portu ${PORT}`);
  if (!process.env.RENDER) console.log(`Lokalno: http://localhost:${PORT}`);
});

function shutdown(signal) {
  console.log(`${signal}: zatvaram DRAW RATIO...`);
  for (const room of rooms.values()) clearRoomTimer(room);
  wss.clients.forEach((ws) => { try { ws.close(1001, 'Server shutting down'); } catch { /* ignore */ } });
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

module.exports = { scoreGuess, pickTask, CFG };
