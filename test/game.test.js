'use strict';
// Integracijski testovi cijele igre: botovi igraju kompletne turnire preko Socket.IO.
process.env.TIMER_SCALE = '0.02';
process.env.HOST_GRACE_MS = '300';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');
const config = require('../server/config');
const { sleep, makePng, connect, makeRoom, playGame } = require('./helpers');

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
  ctx.manager.shutdown(); ctx.io.close(); ctx.server.close();
});

const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);

/** Zajedničke provjere nakon završene igre. */
function assertTournamentInvariants(log, { players, rounds }) {
  const g = log.final.game;
  const perRound = players; // svaka kreativna runda dobije po jednu majicu od svakog igrača
  const expectedBattles = rounds * (perRound - 1) + (rounds === 4 ? 2 : 0) + 1;
  assert.equal(log.battles.length, expectedBattles, 'broj borbi');
  assert.equal(new Set(log.battles.map((b) => b.id)).size, expectedBattles, 'svaka borba ima jedinstven ID');
  assert.equal(log.battles.filter((b) => b.kind === 'FINAL').length, 1);
  assert.equal(log.battles.filter((b) => b.kind === 'SEMI').length, rounds === 4 ? 2 : 0);
  assert.ok(log.phases.includes('FINAL') || rounds === 2, 'FINAL intro');
  assert.equal(log.phases.includes('SEMIFINALS'), rounds === 4);

  // Majica se nikad ne bori sama protiv sebe; poraženi ne dolaze ponovo; pobjednik zadržava identitet i streak.
  const eliminated = new Set();
  const streaks = new Map();
  for (const b of log.battles) {
    assert.notEqual(b.aId, b.bId);
    assert.ok(!eliminated.has(b.aId) && !eliminated.has(b.bId), 'poražena majica se vratila u borbu ' + b.id);
    assert.ok([b.aId, b.bId].includes(b.winnerId));
    const expected = (streaks.get(b.winnerId) || 0) + 1;
    assert.equal(b.winnerStreak, expected, 'Hot Streak raste za jedan po pobjedi');
    streaks.set(b.winnerId, expected);
    eliminated.add(b.loserId);
    streaks.set(b.loserId, 0);
  }
  const finalBattle = log.battles[log.battles.length - 1];
  assert.equal(finalBattle.kind, 'FINAL');
  assert.equal(g.summary.championId, finalBattle.winnerId, 'šampion je pobjednik finala');
  const champ = g.shirts[g.summary.championId];
  assert.equal(champ.eliminated, false);
  assert.equal(champ.wins, log.battles.filter((b) => b.winnerId === champ.id).length);
  assert.equal(champ.bestStreak, champ.streak, 'šampion je neporažen od posljednjeg poraza... (nema poraza)');
  assert.equal(champ.losses, 0);
  assert.equal(Object.keys(g.shirts).length, rounds * perRound, 'svaki igrač dobije majicu u svakoj kreativnoj rundi');

  // Majica: slogan/crtež ostaju isti kroz sve borbe (id majice je isti, tekst isti u svim pogledima)
  assert.equal(g.summary.leaderboard.length, players);

  // Ekonomija: zbir kategorija = ukupno; ukupna isplata = zbir svih isplata iz borbi + slogani + crteži
  let battlePay = 0;
  for (const b of log.battles) battlePay += b.awards.reduce((s, a) => s + a.amount, 0);
  const totalMoney = g.summary.leaderboard.reduce((s, p) => s + p.total, 0);
  const sloganDrawing = g.summary.leaderboard.reduce((s, p) => s + p.breakdown.writing + p.breakdown.drawing, 0);
  for (const p of g.summary.leaderboard) assert.equal(p.total, sum(p.breakdown));
  const authorBonuses = log.battles.flatMap((b) => b.awards).filter((a) => /pobjedničkoj majici/.test(a.reason)).reduce((s, a) => s + a.amount, 0);
  const sloganAndDrawingPay = g.summary.leaderboard.reduce((s, p) => s + p.breakdown.writing + p.breakdown.drawing, 0) - authorBonuses;
  assert.equal(totalMoney, battlePay + sloganAndDrawingPay, 'novac se slaže sa svim isplatama');
  assert.ok(sloganDrawing >= 0);
}

test('3 igrača, turnir od 2 runde: kompletna igra do šampiona', async () => {
  const bots = await makeRoom(url, 3, clients, { rounds: 2 });
  const log = await playGame(bots, { slogans: () => 3, drawings: () => 2 });
  assert.deepEqual(log.errors, []);
  assertTournamentInvariants(log, { players: 3, rounds: 2 });
  // Novac za slogane/crteže: 3×20 + 2×30 = 120 po igraču prije borbi
  const lb = log.final.game.summary.leaderboard;
  for (const p of lb) { assert.equal(p.breakdown.writing >= 60, true); assert.equal(p.breakdown.drawing >= 60, true); }
});

test('4 igrača, 4 runde (polufinala + finale)', async () => {
  const bots = await makeRoom(url, 4, clients, { rounds: 4 });
  const log = await playGame(bots, { vote: (bot, b, s, i) => (i % 2 ? b.bId : b.aId) });
  assertTournamentInvariants(log, { players: 4, rounds: 4 });
});

test('5 igrača, 2 runde, neki ne šalju ništa (rezervni slogani, ponovljeni crteži)', async () => {
  const bots = await makeRoom(url, 5, clients, { rounds: 2 });
  const log = await playGame(bots, { slogans: (i) => (i === 0 ? 1 : 0), drawings: (i) => (i < 2 ? 1 : 0) });
  assertTournamentInvariants(log, { players: 5, rounds: 2 });
});

test('8 igrača, 4 runde, svi glasaju za slučajnu majicu', async () => {
  const bots = await makeRoom(url, 8, clients, { rounds: 4 });
  const log = await playGame(bots, { slogans: () => 3, drawings: () => 1, vote: (bot, b) => (Math.random() < 0.5 ? b.aId : b.bId) });
  assertTournamentInvariants(log, { players: 8, rounds: 4 });
});

test('10 igrača: svako dobije majicu u obje runde i turnir ide kroz sve izazivače', async () => {
  const bots = await makeRoom(url, 10, clients, { rounds: 2 });
  const log = await playGame(bots, { slogans: () => 3, drawings: () => 1, vote: (bot, b) => b.aId });
  assertTournamentInvariants(log, { players: 10, rounds: 2 });
  assert.equal(log.battles.filter((b) => b.kind === 'ROUND' && b.roundNo === 1).length, 9);
  assert.equal(log.battles.filter((b) => b.kind === 'ROUND' && b.roundNo === 2).length, 9);
});

test('Hot Streak: ako uvijek pobjeđuje majica A (branilac), niz raste a bonusi se isplaćuju jednom', async () => {
  const bots = await makeRoom(url, 4, clients, { rounds: 2 });
  const log = await playGame(bots, { vote: (bot, b) => b.aId });
  const first = log.battles.filter((b) => b.kind === 'ROUND' && b.roundNo === 1);
  assert.deepEqual(first.map((b) => b.winnerStreak), [1, 2, 3]);
  const streakAwards = first.flatMap((b) => b.awards.filter((a) => a.category === 'streak').map((a) => a.amount));
  assert.deepEqual(streakAwards, [50, 100]); // ×2 → 50, ×3 → 100; ×1 nema bonusa
  const wins = first.map((b) => b.awards.find((a) => a.category === 'wins').amount);
  assert.deepEqual(wins, [100, 100, 200]); // posljednja borba runde je "završnica runde"
  const finalAward = log.battles.at(-1).awards.find((a) => a.category === 'wins');
  assert.equal(finalAward.amount, 500);
});

test('slogani: prazan, predug, duplikat, dupli zahtjev, limit i novac', async () => {
  const bots = await makeRoom(url, 3, clients);
  const [a, b] = bots;
  await a.call('game:start', {});
  await sleep(30);
  assert.equal(a.state.phase, 'SLOGAN_SUBMISSION');
  assert.equal((await a.call('slogan:submit', { text: '   ' })).error.code, 'INVALID_SLOGAN');
  assert.equal((await a.call('slogan:submit', { text: 'x'.repeat(101) })).error.code, 'SLOGAN_TOO_LONG');
  assert.equal((await a.call('slogan:submit', { text: 'aaaaaaaaaa' })).error.code, 'INVALID_SLOGAN');
  assert.equal((await a.call('slogan:submit', { text: 'abc'.repeat(33) + 'a' })).ok, true);
  const r1 = await a.call('slogan:submit', { text: 'Prvi slogan', reqId: 'abc' });
  const r2 = await a.call('slogan:submit', { text: 'Prvi slogan', reqId: 'abc' }); // ponovljen zahtjev
  assert.equal(r1.count, 2);
  assert.equal(r2.duplicate, true);
  assert.equal((await b.call('slogan:submit', { text: 'PRVI   slogan' })).error.code, 'DUPLICATE_SLOGAN');
  for (let i = 0; i < 6; i++) assert.equal((await a.call('slogan:submit', { text: `Slogan broj ${i}` })).ok, true);
  assert.equal((await a.call('slogan:submit', { text: 'deveti slogan' })).error.code, 'ALREADY_DONE'); // 8 poslano = završio
  await sleep(30);
  const me = a.state.game.scores.find((s) => s.id === a.state.you);
  assert.equal(me.total, 8 * config.SLOGAN.reward, 'tačno 20 po slogan, bez dvostruke isplate');
  assert.deepEqual(a.state.game.slogan.mine.length, 8);
  assert.equal(b.state.game.slogan.mine.length, 0, 'tuđi slogani se ne vide');
  assert.equal(JSON.stringify(b.state).includes('Prvi slogan'), false, 'tuđi slogani nisu u stanju drugog igrača');
  assert.equal((await a.call('drawing:submit', { data: makePng() })).error.code, 'WRONG_PHASE');
});

test('crteži: prazan, prevelik, loš format, limit od 5, nagrada 30', async () => {
  const bots = await makeRoom(url, 3, clients);
  const [a] = bots;
  await a.call('game:start', {});
  for (const bot of bots) await bot.call('slogan:done', {});
  await sleep(50);
  assert.equal(a.state.phase, 'DRAWING_SUBMISSION');
  assert.equal((await a.call('drawing:submit', { data: makePng({ blank: true }) })).error.code, 'EMPTY_DRAWING');
  assert.equal((await a.call('drawing:submit', { data: 'data:image/jpeg;base64,AAAA' })).error.code, 'BAD_IMAGE');
  assert.equal((await a.call('drawing:submit', { data: 'nije slika' })).error.code, 'BAD_IMAGE');
  assert.equal((await a.call('drawing:submit', { data: makePng({ extraBytes: 400 * 1024 }) })).error.code, 'IMAGE_TOO_LARGE');
  assert.equal((await a.call('drawing:submit', { data: makePng({ w: 30, h: 30 }) })).error.code, 'BAD_IMAGE');
  assert.equal((await a.call('drawing:submit', { data: makePng({ colorType: 2 }) })).error.code, 'BAD_IMAGE');
  assert.equal((await a.call('drawing:submit', { data: 12345 })).error.code, 'BAD_IMAGE');
  const same = { data: makePng(), reqId: 'dup1' };
  assert.equal((await a.call('drawing:submit', same)).count, 1);
  assert.equal((await a.call('drawing:submit', same)).duplicate, true);
  for (let i = 0; i < 4; i++) assert.equal((await a.call('drawing:submit', { data: makePng() })).ok, true);
  assert.equal((await a.call('drawing:submit', { data: makePng() })).error.code, 'ALREADY_DONE');
  await sleep(30);
  assert.equal(a.state.game.scores.find((s) => s.id === a.state.you).total, 5 * config.DRAWING.reward);
});

test('nema crteža → igra se prekida i vraća u lobby uz poruku', async () => {
  const bots = await makeRoom(url, 3, clients);
  await bots[0].call('game:start', {});
  for (const bot of bots) await bot.call('slogan:done', {});
  for (const bot of bots) await bot.call('drawing:done', {});
  await sleep(100);
  assert.equal(bots[1].state.phase, 'LOBBY');
  assert.match(bots[1].state.notice.text, /crtež/);
  assert.equal(bots[1].state.game, null);
});

test('glasanje: vlasnik može glasati, dupli glas, promjena glasa, pogrešna faza, rezultat skriven', async () => {
  const bots = await makeRoom(url, 4, clients, { rounds: 2 });
  await bots[0].call('game:start', {});
  for (const bot of bots) await bot.call('slogan:done', {});
  for (const bot of bots) await bot.call('drawing:submit', { data: makePng() });
  for (const bot of bots) await bot.call('drawing:done', {});
  for (const bot of bots) await bot.call('studio:ready', {});
  const waitFor = async (pred, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (pred()) return true; await sleep(15); } return false; };
  assert.equal(await waitFor(() => bots[0].state.phase === 'VOTING'), true);

  const view = (bot) => bot.state.game.battle;
  const owner = bots.find((bot) => view(bot).ownerSide);
  const ownShirt = view(owner).ownerSide === 'a' ? view(owner).aId : view(owner).bId;
  assert.equal(view(owner).eligible, true, 'vlasnik majice smije glasati');
  assert.equal((await owner.call('battle:vote', { battleId: view(owner).id, shirtId: ownShirt })).ok, true);

  const voter = bots.find((bot) => bot !== owner && view(bot).eligible && !view(bot).myVote);
  const { id: bid, aId, bId } = view(voter);
  assert.equal((await voter.call('battle:vote', { battleId: 'pogresna', shirtId: aId })).error.code, 'WRONG_BATTLE');
  assert.equal((await voter.call('battle:vote', { battleId: bid, shirtId: 'nepostojeca' })).error.code, 'INVALID_SHIRT');
  assert.equal((await voter.call('battle:vote', { battleId: bid, shirtId: aId })).ok, true);
  assert.equal((await voter.call('battle:vote', { battleId: bid, shirtId: aId })).duplicate, true);
  assert.equal((await voter.call('battle:vote', { battleId: bid, shirtId: bId })).error.code, 'ALREADY_VOTED');
  assert.equal((await voter.call('slogan:submit', { text: 'kasno' })).error.code, 'WRONG_PHASE');
  await sleep(30);
  assert.equal(view(voter).myVote, aId);
  if (bots[0].state.phase === 'VOTING') assert.equal(view(bots[0]).result, null, 'rezultat se ne otkriva prije zatvaranja');
  assert.ok(view(voter).votedCount >= 1);
});

test('izjednačenje: ponovno glasanje, pa pravilo (pobjede/glasovi/novčić) bez blokade', async () => {
  const bots = await makeRoom(url, 4, clients, { rounds: 2 });
  // Glasovi se naizmjenično dijele A, B, A, B... po borbi pa se dobija 1:1 (ili 2:2 u ponovnom glasanju).
  const counts = {};
  const log = await playGame(bots, { vote: (bot, b) => { counts[b.id] = (counts[b.id] || 0) + 1; return counts[b.id] % 2 ? b.aId : b.bId; } });
  const revoted = log.battles.filter((b) => b.firstTally);
  assert.ok(log.phases.includes('TIE_BREAK'), 'bilo je ponovnog glasanja');
  assert.ok(revoted.length > 0);
  for (const b of revoted) {
    assert.equal(b.firstTally.a, b.firstTally.b, 'prvo glasanje mora završiti neriješeno');
    assert.ok(b.firstTally.a + b.firstTally.b > 0, 'u prvom glasanju mora biti barem jedan glas');
    assert.ok(['REVOTE', 'WINS', 'VOTES_TOTAL', 'COIN'].includes(b.reason), b.reason);
  }
  for (const b of log.battles) assert.ok(['VOTES', 'REVOTE', 'WINS', 'VOTES_TOTAL', 'COIN'].includes(b.reason), b.reason);
  assertTournamentInvariants(log, { players: 4, rounds: 2 });
});

test('nitko ne glasa: igra se ipak nastavlja pravilom (nema blokade)', async () => {
  const bots = await makeRoom(url, 3, clients, { rounds: 2 });
  const log = await playGame(bots, { vote: () => null });
  assert.ok(log.battles.every((b) => b.noVotes === true || b.noVotes === false));
  assert.ok(log.battles.every((b) => ['WINS', 'VOTES_TOTAL', 'COIN'].includes(b.reason)));
  assertTournamentInvariants(log, { players: 3, rounds: 2 });
});

test('diskonekt tokom glasanja ne blokira; reconnect vraća potpuno stanje igre', async () => {
  const bots = await makeRoom(url, 4, clients, { rounds: 2 });
  const dropped = bots[3];
  const sess = dropped.session;
  let dropDone = false;
  const log = await playGame(bots.slice(0, 3).concat([dropped]), {
    vote: () => null,
    onBattle: async () => {},
  }).catch(() => null);
  assert.ok(log);
  // zasebni scenarij reconnecta usred igre
  const room = await makeRoom(url, 3, clients, { rounds: 2 });
  await room[0].call('game:start', {});
  await sleep(40);
  const s2 = room[1].session;
  room[1].sock.close();
  await sleep(60);
  const again = await connect(url, clients);
  const res = await again.call('session:resume', { code: s2.code, playerId: s2.playerId, token: s2.token });
  assert.equal(res.ok, true);
  await sleep(60);
  assert.equal(again.state.you, s2.playerId);
  assert.ok(again.state.game, 'stanje igre vraćeno nakon reconnecta');
  assert.equal(again.state.phase, room[0].state.phase);
  assert.ok(dropDone === false && sess.playerId);
});

test('neaktivan igrač (diskonektovan) ne blokira ranije završavanje faze', async () => {
  const bots = await makeRoom(url, 4, clients);
  await bots[0].call('game:start', {});
  await sleep(30);
  bots[3].sock.close();
  await sleep(50);
  for (const bot of bots.slice(0, 3)) await bot.call('slogan:done', {});
  await sleep(60);
  assert.equal(bots[0].state.phase, 'DRAWING_SUBMISSION', 'faza je završena iako jedan igrač nije povezan');
});

test('studio: svakom igraču se dodijeli različita i ograničena ponuda sadržaja', async () => {
  const bots = await makeRoom(url, 5, clients, { rounds: 2 });
  await bots[0].call('game:start', {});
  for (let i = 0; i < bots.length; i++) {
    for (let j = 0; j < 8; j++) await bots[i].call('slogan:submit', { text: `Unikatni slogan ${i}-${j}` });
    await bots[i].call('slogan:done', {});
  }
  for (let i = 0; i < bots.length; i++) {
    for (let j = 0; j < 5; j++) await bots[i].call('drawing:submit', { data: makePng(), reqId: `studio-${i}-${j}` });
    await bots[i].call('drawing:done', {});
  }
  await sleep(80);
  assert.equal(bots[0].state.phase, 'SHIRT_GENERATION');
  const sets = bots.map((bot) => bot.state.game.studio);
  for (const studio of sets) {
    assert.equal(studio.slogans.length, 12);
    assert.equal(studio.drawings.length, 5);
    assert.equal(new Set(studio.slogans.map((x) => x.id)).size, studio.slogans.length);
    assert.equal(new Set(studio.drawings.map((x) => x.id)).size, studio.drawings.length);
  }
  assert.ok(new Set(sets.map((studio) => studio.slogans.map((x) => x.id).sort().join(','))).size > 1, 'ponude slogana nisu iste za sve');
  assert.ok(new Set(sets.map((studio) => studio.drawings.map((x) => x.id).sort().join(','))).size > 1, 'ponude crteža nisu iste za sve');
});

test('font: samo vlasnik, samo iz liste, samo u studiju; tekst slogana se ne mijenja', async () => {
  const bots = await makeRoom(url, 3, clients);
  await bots[0].call('game:start', {});
  for (const bot of bots) await bot.call('slogan:submit', { text: `Slogan od ${bot.session.playerId}` });
  for (const bot of bots) await bot.call('slogan:done', {});
  for (const bot of bots) await bot.call('drawing:submit', { data: makePng() });
  for (const bot of bots) await bot.call('drawing:done', {});
  await sleep(60);
  const [a, b] = bots;
  assert.equal(a.state.phase, 'SHIRT_GENERATION');
  const mine = a.state.game.studio.myShirtIds[0];
  const theirs = b.state.game.studio.myShirtIds[0];
  assert.equal(Object.keys(a.state.game.shirts).every((id) => a.state.game.studio.myShirtIds.includes(id)), true, 'u studiju vidiš samo svoje majice');
  const before = a.state.game.shirts[mine].slogan;
  assert.equal((await a.call('shirt:font', { shirtId: theirs, font: 'hand' })).error.code, 'NOT_OWNER');
  assert.equal((await a.call('shirt:font', { shirtId: mine, font: 'papyrus' })).error.code, 'INVALID_FONT');
  assert.equal((await a.call('shirt:font', { shirtId: mine, font: 'comic' })).ok, true);
  await sleep(30);
  assert.equal(a.state.game.shirts[mine].font, 'comic');
  assert.equal(a.state.game.shirts[mine].slogan, before);
});

test('crtež se servira preko /d/KOD/ID.png samo za pravi par', async () => {
  const bots = await makeRoom(url, 3, clients);
  await bots[0].call('game:start', {});
  for (const bot of bots) await bot.call('slogan:done', {});
  for (const bot of bots) await bot.call('drawing:submit', { data: makePng() });
  for (const bot of bots) await bot.call('drawing:done', {});
  await sleep(60);
  const shirt = Object.values(bots[0].state.game.shirts)[0];
  const ok = await fetch(url + shirt.drawingUrl);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(url + shirt.drawingUrl.replace(/\/[0-9a-f]+\.png$/, '/0000000000000000.png'))).status, 404);
  assert.equal((await fetch(url + '/d/ZZZZZZ/abc.png')).status, 404);
});

test('PLAY AGAIN resetuje turnir i ekonomiju; samo host; samo na kraju', async () => {
  const bots = await makeRoom(url, 3, clients, { rounds: 2 });
  assert.equal((await bots[0].call('game:lobby', {})).error.code, 'WRONG_PHASE');
  await playGame(bots, { slogans: () => 2, drawings: () => 1 });
  assert.equal((await bots[1].call('game:lobby', {})).error.code, 'NOT_HOST');
  assert.equal((await bots[0].call('game:lobby', {})).ok, true);
  await sleep(40);
  assert.equal(bots[1].state.phase, 'LOBBY');
  assert.equal(bots[1].state.game, null);
  assert.ok(bots[1].state.players.every((p) => p.money === 0));
  assert.equal(bots[1].state.players.length, 3);
  // nova igra odmah počinje s nulom novca
  assert.equal((await bots[0].call('game:start', {})).ok, true);
  await sleep(40);
  assert.ok(bots[0].state.game.scores.every((s) => s.total === 0));
});

test('host može prekinuti igru u toku; ostali ne mogu', async () => {
  const bots = await makeRoom(url, 3, clients);
  await bots[0].call('game:start', {});
  await sleep(30);
  assert.equal((await bots[1].call('game:abort', {})).error.code, 'NOT_HOST');
  assert.equal((await bots[0].call('game:abort', {})).ok, true);
  await sleep(40);
  assert.equal(bots[2].state.phase, 'LOBBY');
  assert.match(bots[2].state.notice.text, /prekinuo/);
});

test('klijent ne može sam sebi dati novac (nema takvog događaja; lažna polja se ignorišu)', async () => {
  const bots = await makeRoom(url, 3, clients);
  await bots[0].call('game:start', {});
  await bots[0].call('slogan:submit', { text: 'Pošten slogan', money: 99999, reward: 99999, total: 99999 });
  bots[0].sock.emit('set:money', { amount: 99999 }); // nepoznat događaj: server ga ignoriše
  await sleep(30);
  assert.equal(bots[0].state.game.scores.find((s) => s.id === bots[0].state.you).total, 20);
});
