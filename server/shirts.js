'use strict';
// Formiranje majica: slogani + crteži + vlasnici. Cilj: raznovrsnost i pravednost, bez garancije pobjede.

const config = require('./config');
const { HOUSE_SLOGANS } = require('./content');
const { shuffle, pickOne } = require('./util');

/** Uzima `count` stavki tako da autori dolaze na red naizmjenično (ko napiše više, ne dominira). */
function pickFair(items, count) {
  const byAuthor = new Map();
  for (const item of shuffle(items)) {
    const key = item.authorId || '__house';
    if (!byAuthor.has(key)) byAuthor.set(key, []);
    byAuthor.get(key).push(item);
  }
  const queues = shuffle([...byAuthor.values()]);
  const out = [];
  while (out.length < count && queues.some((q) => q.length)) {
    for (const q of queues) {
      if (out.length >= count) break;
      if (q.length) out.push(q.shift());
    }
  }
  return out;
}

const sameGroup = (i, j, perRound) => Math.floor(i / perRound) === Math.floor(j / perRound);

/**
 * @param slogans   [{id,text,authorId}]
 * @param drawings  [{id,authorId}]
 * @returns         niz majica dužine `count`; uzastopni komadi od `perRound` čine jednu glavnu rundu.
 */
function buildShirts({ slogans, drawings, playerIds, count, perRound }) {
  if (!playerIds.length) throw new Error('Za izradu majica potreban je barem jedan igrač.');
  if (!drawings.length) throw new Error('Nije poslan nijedan crtež.');

  // Prvo dodijeli vlasnike. Tek zatim biramo sadržaj, jer vlasnik nikad ne smije
  // dobiti vlastiti slogan ili crtež — ni pri prvom štampanju ni pri kasnijoj izmjeni.
  const eligibleOwners = playerIds.filter((id) => drawings.some((d) => d.authorId !== id));
  if (!eligibleOwners.length) throw new Error('Potrebni su crteži najmanje dva različita igrača.');
  const ownerPool = eligibleOwners.length ? eligibleOwners : playerIds;
  const cycle = Array.from({ length: count }, (_, i) => ownerPool[i % ownerPool.length]);
  let owners = cycle;
  let bestOwnerScore = Infinity;
  for (let attempt = 0; attempt < 500 && bestOwnerScore > 0; attempt++) {
    const candidate = shuffle(cycle);
    let score = 0;
    for (let r = 0; r * perRound < count; r++) {
      const group = candidate.slice(r * perRound, (r + 1) * perRound);
      score += (group.length - new Set(group).size) * 4;
    }
    if (score < bestOwnerScore) { bestOwnerScore = score; owners = candidate; }
  }

  const chosenSlogans = [];
  const chosenDrawings = [];
  const usedSloganIdsByRound = new Set();
  const usedDrawingIdsByRound = new Set();
  const housePool = shuffle(HOUSE_SLOGANS.map((text, i) => ({ id: `house${i}`, text, authorId: null })));

  for (let i = 0; i < count; i++) {
    const ownerId = owners[i];
    const roundKey = Math.floor(i / perRound);
    const validSlogans = slogans.filter((s) => s.authorId !== ownerId);
    const validDrawings = drawings.filter((d) => d.authorId !== ownerId);
    if (!validDrawings.length) throw new Error('Potrebni su crteži najmanje dva različita igrača.');

    let sloganPool = validSlogans.filter((s) => !usedSloganIdsByRound.has(`${roundKey}:${s.id}`));
    if (!sloganPool.length) sloganPool = validSlogans;
    let slogan;
    if (sloganPool.length) slogan = pickOne(sloganPool);
    else {
      let house = housePool.find((s) => !usedSloganIdsByRound.has(`${roundKey}:${s.id}`));
      if (!house) house = pickOne(housePool);
      slogan = house;
    }
    usedSloganIdsByRound.add(`${roundKey}:${slogan.id}`);
    chosenSlogans.push(slogan);

    let drawingPool = validDrawings.filter((d) => !usedDrawingIdsByRound.has(`${roundKey}:${d.id}`));
    if (!drawingPool.length) drawingPool = validDrawings;
    const drawing = pickOne(drawingPool);
    usedDrawingIdsByRound.add(`${roundKey}:${drawing.id}`);
    chosenDrawings.push(drawing);
  }

  return chosenSlogans.map((slogan, i) => ({
    id: `s${i + 1}`,
    number: i + 1,
    slogan: { id: slogan.id, text: slogan.text, authorId: slogan.authorId },
    drawing: { id: chosenDrawings[i].id, authorId: chosenDrawings[i].authorId },
    ownerId: owners[i],
    font: config.FONTS[0],
    fabric: pickOne(config.FABRICS),
    wins: 0, losses: 0, streak: 0, bestStreak: 0,
    votesReceived: 0, earned: 0,
    eliminated: false, revealed: false, authorPaid: false,
  }));
}

module.exports = { buildShirts, pickFair };
