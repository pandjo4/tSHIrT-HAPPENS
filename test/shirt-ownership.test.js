'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildShirts } = require('../server/shirts');

test('vlasnik majice nikad ne dobije vlastiti slogan ni crtež', () => {
  const playerIds = ['p1', 'p2', 'p3'];
  const slogans = playerIds.map((authorId, i) => ({ id: `s${i}`, text: `Slogan ${i}`, authorId }));
  const drawings = playerIds.map((authorId, i) => ({ id: `d${i}`, authorId }));
  for (let attempt = 0; attempt < 50; attempt++) {
    const shirts = buildShirts({ slogans, drawings, playerIds, count: 8, perRound: 8 });
    assert.equal(shirts.length, 8);
    for (const shirt of shirts) {
      assert.notEqual(shirt.slogan.authorId, shirt.ownerId);
      assert.notEqual(shirt.drawing.authorId, shirt.ownerId);
    }
  }
});
