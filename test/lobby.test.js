'use strict';
// Integracijski testovi room sistema preko pravih Socket.IO konekcija.
process.env.HOST_GRACE_MS = '300';
process.env.LOBBY_REMOVE_GRACE_MS = '700';

const test = require('node:test');
const assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const { createServer } = require('../server');
const config = require('../server/config');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ctx;
let url;
const clients = [];

test.before(async () => {
  ctx = createServer();
  await new Promise((r) => ctx.server.listen(0, r));
  url = `http://localhost:${ctx.server.address().port}`;
});

test.after(() => {
  clients.forEach((c) => c.sock.close());
  ctx.manager.shutdown();
  ctx.io.close();
  ctx.server.close();
});

async function connect() {
  const sock = io(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  await new Promise((res, rej) => {
    sock.on('connect', res);
    sock.on('connect_error', rej);
  });
  const c = { sock, state: null, call: (ev, p) => new Promise((r) => sock.emit(ev, p, r)) };
  sock.on('state', (s) => { c.state = s; });
  clients.push(c);
  return c;
}

async function makeRoom(extraPlayers = 0) {
  const host = await connect();
  const created = await host.call('room:create', { name: 'Host', icon: 'plunger' });
  assert.equal(created.ok, true);
  const players = [host];
  const sessions = [created];
  for (let i = 1; i <= extraPlayers; i++) {
    const c = await connect();
    const r = await c.call('room:join', { code: created.code, name: `Igrac${i}`, icon: config.ICON_IDS[i % config.ICON_IDS.length] });
    assert.equal(r.ok, true, JSON.stringify(r));
    players.push(c);
    sessions.push(r);
  }
  await sleep(50);
  return { code: created.code, players, sessions };
}

test('kod sobe ima 6 čitljivih znakova bez O/0/I/1/L', async () => {
  const host = await connect();
  const r = await host.call('room:create', { name: 'A', icon: 'plunger' });
  assert.match(r.code, /^[A-HJKMNP-Z2-9]{6}$/);
});

test('10 igrača ulazi, jedanaesti dobija ROOM_FULL', async () => {
  const room = await makeRoom(9);
  assert.equal(room.players[0].state.players.length, 10);
  const eleventh = await connect();
  const r = await eleventh.call('room:join', { code: room.code, name: 'Jedanaesti', icon: 'plunger' });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'ROOM_FULL');
});

test('neispravan kod, prazno ime, nevažeća ikona, ponovljena ikona i ime', async () => {
  const room = await makeRoom(1);
  const c = await connect();
  assert.equal((await c.call('room:join', { code: 'ZZZZZZ', name: 'X', icon: 'stapler' })).error.code, 'ROOM_NOT_FOUND');
  assert.equal((await c.call('room:join', { code: room.code, name: '   ', icon: 'stapler' })).error.code, 'INVALID_NAME');
  assert.equal((await c.call('room:join', { code: room.code, name: 'X', icon: 'dragon' })).error.code, 'INVALID_ICON');
  assert.equal((await c.call('room:join', { code: room.code, name: 'X', icon: 'plunger' })).ok, true, 'ponovljena ikona je dozvoljena');
  const c2 = await connect();
  assert.equal((await c2.call('room:join', { code: room.code, name: 'host', icon: 'stapler' })).error.code, 'NAME_TAKEN');
  const info = await c.call('room:info', { code: room.code.toLowerCase() });
  assert.deepEqual(info.takenIcons.sort(), ['plunger', config.ICON_IDS[1], 'plunger'].sort());
});

test('ime se skraćuje na 16 znakova, a HTML ostaje običan tekst', async () => {
  const host = await connect();
  const r = await host.call('room:create', { name: '<img src=x onerror=alert(1)>', icon: 'duck' });
  assert.equal(r.ok, true);
  await sleep(30);
  assert.equal(host.state.players[0].name, '<img src=x onerr');
  assert.equal(host.state.players[0].name.length, 16);
});

test('START: blokiran ispod 3 igrača i za ne-hosta; prolazi validaciju sa 3', async () => {
  const room = await makeRoom(0);
  const [host] = room.players;
  assert.equal(host.state.canStart, false);
  assert.equal((await host.call('game:start', {})).error.code, 'NOT_ENOUGH_PLAYERS');

  const two = await makeRoom(1);
  assert.equal((await two.players[0].call('game:start', {})).error.code, 'NOT_ENOUGH_PLAYERS');

  const three = await makeRoom(2);
  assert.equal(three.players[0].state.canStart, true);
  assert.equal((await three.players[1].call('game:start', {})).error.code, 'NOT_HOST');
  assert.equal((await three.players[0].call('game:start', {})).ok, true);
  await sleep(50);
  assert.equal(three.players[1].state.phase, 'SLOGAN_SUBMISSION');
  assert.equal((await connect().then((c) => c.call('room:join', { code: three.code, name: 'Kasno', icon: 'stapler' }))).error.code, 'GAME_STARTED');
});

test('host bira 2 ili 4 runde; ostalo odbijeno; ne-host ne može', async () => {
  const room = await makeRoom(2);
  const [host, p2] = room.players;
  assert.equal(host.state.settings.rounds, 2);
  assert.equal((await host.call('room:setRounds', { rounds: 4 })).ok, true);
  await sleep(30);
  assert.equal(p2.state.settings.rounds, 4);
  assert.equal((await host.call('room:setRounds', { rounds: 3 })).error.code, 'INVALID_ROUNDS');
  assert.equal((await p2.call('room:setRounds', { rounds: 2 })).error.code, 'NOT_HOST');
});

test('host podešava trajanje slogana, crtanja i sklapanja majice', async () => {
  const room = await makeRoom(2);
  const host = room.players[0];
  const saved = await host.call('room:setDurations', { sloganSeconds: 75, drawingSeconds: 150, studioSeconds: 180 });
  assert.equal(saved.ok, true);
  await sleep(20);
  assert.equal(host.state.settings.sloganSeconds, 75);
  assert.equal(host.state.settings.drawingSeconds, 150);
  assert.equal(host.state.settings.studioSeconds, 180);
  assert.equal((await host.call('room:setDurations', { sloganSeconds: 10, drawingSeconds: 150, studioSeconds: 180 })).error.code, 'INVALID_DURATION');
});

test('reconnect: refresh vraća igrača s istim ID-em; pogrešan token se odbija', async () => {
  const room = await makeRoom(2);
  const [host, p2] = room.players;
  const s2 = room.sessions[1];
  p2.sock.close();
  await sleep(80);
  assert.equal(host.state.players.find((p) => p.id === s2.playerId).connected, false);

  const again = await connect();
  const bad = await again.call('session:resume', { code: room.code, playerId: s2.playerId, token: 'pogresan' });
  assert.equal(bad.error.code, 'SESSION_INVALID');
  const good = await again.call('session:resume', { code: room.code, playerId: s2.playerId, token: s2.token });
  assert.equal(good.ok, true);
  await sleep(50);
  assert.equal(host.state.players.find((p) => p.id === s2.playerId).connected, true);
  assert.equal(again.state.you, s2.playerId);
  assert.equal(host.state.players.length, 3);
});

test('isti igrač s drugog socketa preuzima sesiju (nema duplog igrača)', async () => {
  const room = await makeRoom(2);
  const s2 = room.sessions[1];
  const replaced = new Promise((r) => room.players[1].sock.once('session:replaced', r));
  const other = await connect();
  assert.equal((await other.call('session:resume', { code: room.code, playerId: s2.playerId, token: s2.token })).ok, true);
  await replaced;
  await sleep(50);
  assert.equal(room.players[0].state.players.length, 3);
});

test('host se ne vrati: uloga prelazi na sljedećeg, a prekinuti igrač se uklanja iz lobbyja', async () => {
  const room = await makeRoom(2);
  const [host, p2] = room.players;
  const hostSession = room.sessions[0];
  host.sock.close();
  await sleep(500); // > HOST_GRACE_MS
  assert.equal(p2.state.hostId, room.sessions[1].playerId);
  await sleep(500); // > LOBBY_REMOVE_GRACE_MS
  assert.equal(p2.state.players.some((p) => p.id === hostSession.playerId), false);
  assert.equal(p2.state.players.length, 2);
});

test('host koji se vrati unutar tolerancije ostaje host', async () => {
  const room = await makeRoom(2);
  const hostSession = room.sessions[0];
  room.players[0].sock.close();
  await sleep(100);
  const back = await connect();
  assert.equal((await back.call('session:resume', { code: room.code, playerId: hostSession.playerId, token: hostSession.token })).ok, true);
  await sleep(400);
  assert.equal(room.players[1].state.hostId, hostSession.playerId);
});

test('leave u lobbyju oslobađa ikonu i prenosi hosta', async () => {
  const room = await makeRoom(2);
  const [host, p2] = room.players;
  assert.equal((await host.call('room:leave', {})).ok, true);
  await sleep(50);
  assert.equal(p2.state.hostId, room.sessions[1].playerId);
  const info = await p2.call('room:info', { code: room.code });
  assert.equal(info.takenIcons.includes('plunger'), false);
});

test('rate limit odbija zatrpavanje događajima', async () => {
  const c = await connect();
  const results = await Promise.all(
    Array.from({ length: 80 }, () => c.call('room:info', { code: 'AAAAAA' }))
  );
  assert.ok(results.some((r) => r.error && r.error.code === 'RATE_LIMITED'));
});

test('neispravan oblik paketa ne ruši server', async () => {
  const c = await connect();
  assert.equal((await c.call('room:create', null)).error.code, 'INVALID_NAME');
  assert.equal((await c.call('room:create', 'tekst')).error.code, 'INVALID_NAME');
  assert.equal((await c.call('room:join', [1, 2])).error.code, 'ROOM_NOT_FOUND');
  assert.equal((await c.call('room:setRounds', {})).error.code, 'NOT_IN_ROOM');
});
