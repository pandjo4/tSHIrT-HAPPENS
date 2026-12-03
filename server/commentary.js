'use strict';
// Bira komentare bez ponavljanja unutar jedne igre.

const { COMMENTARY } = require('./content');
const { pickOne } = require('./util');

class Commentator {
  constructor() {
    this.used = new Set();
  }

  /** @param kind ključ iz COMMENTARY; ako je ponestalo neiskorištenih, krugovi se resetuju. */
  pick(kind) {
    const pool = COMMENTARY[kind] || COMMENTARY.generic;
    let fresh = pool.filter((line) => !this.used.has(line));
    if (!fresh.length) {
      pool.forEach((line) => this.used.delete(line));
      fresh = pool;
    }
    const line = pickOne(fresh);
    this.used.add(line);
    return line;
  }

  /** Bira najprikladniju kategoriju prema ishodu borbe. */
  forResult({ isFinal, streak, endedStreak, tied, noVotes, a, b }) {
    if (isFinal) return this.pick('champion');
    if (noVotes) return this.pick('noVotes');
    if (tied) return this.pick('tie');
    if (streak >= 3) return this.pick('streak3');
    if (streak === 2) return this.pick('streak2');
    if (endedStreak >= 2) return this.pick('streakEnded');
    const total = a + b;
    if (total >= 2 && (a === 0 || b === 0)) return this.pick('landslide');
    if (total >= 3 && Math.abs(a - b) === 1) return this.pick('close');
    return this.pick('generic');
  }
}

module.exports = { Commentator };
