'use strict';
// Ekonomija (INK). Svaka isplata nosi jedinstven ključ događaja pa se ista isplata nikad ne izvrši dvaput
// (dupli klik, reconnect, ponovljen zahtjev).

const CATEGORIES = ['writing', 'drawing', 'wins', 'streak', 'voting'];

class Economy {
  constructor(playerIds) {
    this.accounts = new Map(playerIds.map((id) => [id, Object.fromEntries(CATEGORIES.map((c) => [c, 0]))]));
    this.paidKeys = new Set();
  }

  /** @returns true ako je isplaćeno, false ako je ključ već iskorišten ili igrač/iznos nisu važeći. */
  award(playerId, category, amount, eventKey) {
    const account = this.accounts.get(playerId);
    if (!account || !CATEGORIES.includes(category) || !(amount > 0)) return false;
    const key = `${playerId}|${eventKey}`;
    if (this.paidKeys.has(key)) return false;
    this.paidKeys.add(key);
    account[category] += amount;
    return true;
  }

  total(playerId) {
    const account = this.accounts.get(playerId);
    return account ? CATEGORIES.reduce((sum, c) => sum + account[c], 0) : 0;
  }

  breakdown(playerId) {
    return { ...this.accounts.get(playerId) };
  }
}

module.exports = { Economy, CATEGORIES };
