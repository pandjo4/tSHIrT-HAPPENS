'use strict';
// Pomoćne funkcije za testove: PNG generator i botovi koji igraju preko pravih Socket.IO konekcija.
const zlib = require('zlib');
const { io } = require('socket.io-client');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** RGBA PNG; blank = potpuno prozirna slika. */
function makePng({ w = 128, h = 128, blank = false, colorType = 6, extraBytes = 0 } = {}) {
  const ch = colorType === 6 ? 4 : 2;
  const rowBytes = 1 + w * ch;
  const raw = Buffer.alloc(h * rowBytes);
  if (!blank) for (let y = 40; y < 60; y++) for (let x = 40; x < 80; x++) { const o = y * rowBytes + 1 + x * ch; raw[o] = 20; raw[o + ch - 1] = 255; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = colorType;
  const idat = zlib.deflateSync(raw);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0)), Buffer.alloc(extraBytes, 1)]);
  return 'data:image/png;base64,' + png.toString('base64');
}

async function connect(url, clients) {
  const sock = io(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  await new Promise((res, rej) => { sock.on('connect', res); sock.on('connect_error', rej); });
  const c = { sock, state: null, call: (ev, p) => new Promise((r) => sock.emit(ev, p, r)), session: null };
  sock.on('state', (s) => { c.state = s; if (c.onState) c.onState(s); });
  if (clients) clients.push(c);
  return c;
}

/** Soba s `n` igrača (prvi je host). */
async function makeRoom(url, n, clients, { rounds = 2 } = {}) {
  const ICONS = ['plunger', 'cone', 'stapler', 'can', 'duck', 'bin', 'vacuum', 'spider'];
  const bots = [];
  for (let i = 0; i < n; i++) {
    const c = await connect(url, clients);
    const r = i === 0
      ? await c.call('room:create', { name: `Bot${i}`, icon: ICONS[i % ICONS.length] })
      : await c.call('room:join', { code: bots[0].session.code, name: `Bot${i}`, icon: ICONS[i % ICONS.length] });
    if (!r.ok) throw new Error(JSON.stringify(r));
    c.session = r;
    bots.push(c);
  }
  await bots[0].call('room:setRounds', { rounds });
  await sleep(30);
  return bots;
}

/**
 * Pokreće igru i igra je do kraja. Opcije:
 *  slogans(i) → broj slogana koje bot i šalje, drawings(i) → broj crteža, vote(bot, battle, state) → shirtId ili null
 * Vraća zapis svih viđenih stanja.
 */
function playGame(bots, { slogans = () => 2, drawings = () => 1, vote, onBattle } = {}) {
  const log = { phases: [], errors: [], battles: [], final: null };
  const acted = new Set();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('igra nije završena na vrijeme; faze: ' + log.phases.join(','))), 60000);
    bots.forEach((bot, i) => {
      bot.onState = async (s) => {
        const g = s.game;
        if (!g || bot.stopped) return;
        const key = (tag) => `${i}:${g.seq}:${tag}`;
        const once = (tag) => { if (acted.has(key(tag))) return false; acted.add(key(tag)); return true; };
        if (i === 0 && (log.phases[log.phases.length - 1] !== s.phase)) log.phases.push(s.phase);
        try {
          if (s.phase === 'SLOGAN_SUBMISSION' && once('sl')) {
            for (let k = 0; k < slogans(i); k++) { const r = await bot.call('slogan:submit', { text: `Slogan ${i}-${k} ${Math.random().toString(36).slice(2, 7)}`, reqId: `r${i}${k}${Date.now()}${Math.random()}` }); if (!r.ok) log.errors.push(r.error.code); }
            await bot.call('slogan:done', {});
          } else if (s.phase === 'DRAWING_SUBMISSION' && once('dr')) {
            for (let k = 0; k < drawings(i); k++) { const r = await bot.call('drawing:submit', { data: makePng(), reqId: `d${i}${k}${Math.random()}` }); if (!r.ok) log.errors.push(r.error.code); }
            await bot.call('drawing:done', {});
          } else if (s.phase === 'SHIRT_GENERATION' && once('st')) {
            await bot.call('studio:ready', {});
          } else if ((s.phase === 'VOTING' || s.phase === 'TIE_BREAK') && g.battle && g.battle.eligible && !g.battle.myVote && once('vt')) {
            const pick = vote ? vote(bot, g.battle, s, i) : g.battle.aId;
            if (pick) { const r = await bot.call('battle:vote', { battleId: g.battle.id, shirtId: pick }); if (!r.ok) log.errors.push(r.error.code); }
          } else if (s.phase === 'BATTLE_RESULTS' && i === 0 && once('br')) {
            const b = g.battle; log.battles.push({ id: b.id, kind: b.kind, roundNo: b.roundNo, aId: b.aId, bId: b.bId, ...b.result, label: b.label });
            if (onBattle) onBattle(b, s);
          } else if (s.phase === 'GAME_RESULTS' && i === 0 && once('end')) {
            log.final = s; clearTimeout(timeout); resolve(log);
          }
        } catch (e) { reject(e); }
      };
      if (bot.state) bot.onState(bot.state);
    });
    bots[0].call('game:start', {}).then((r) => { if (!r.ok) reject(new Error(JSON.stringify(r))); });
  });
}

module.exports = { sleep, makePng, connect, makeRoom, playGame };
