'use strict';
// Turnirski engine. Ne zna ništa o mreži ni novcu – samo ko se s kim bori i ko ide dalje.
//
// Glavna runda = "kralj brda": majica 1 protiv majice 2, pobjednik protiv majice 3, ... dok se ne potroše izazivači.
// Pobjednik runde je ista majica (isti objekat/ID, isti Hot Streak) koja je pobijedila u posljednjoj borbi.
//   2 runde: pobjednik R1 protiv pobjednika R2 = finale.
//   4 runde: R1w vs R2w, R3w vs R4w = polufinala, pa finale.

class Tournament {
  /** @param shirtIds poredani ID-evi; uzastopni komadi od `perRound` čine jednu rundu */
  constructor({ rounds, shirtIds, perRound }) {
    this.rounds = rounds;
    this.groups = [];
    for (let i = 0; i < shirtIds.length; i += perRound) this.groups.push(shirtIds.slice(i, i + perRound));
    this.roundWinners = [];
    this.semiWinners = [];
    this.finalWinner = null;
    this.stage = 'ROUND'; // ROUND | SEMI | FINAL | DONE
    this.beginRound(0);
  }

  beginRound(index) {
    this.roundNo = index + 1;
    this.defender = this.groups[index][0];
    this.queue = this.groups[index].slice(1);
    this.battleIndex = 0;
  }

  /** Opis sljedeće borbe (ne mijenja stanje). */
  peek() {
    if (this.stage === 'ROUND') {
      return {
        kind: 'ROUND', roundNo: this.roundNo, index: this.battleIndex + 1, total: this.groups[this.roundNo - 1].length - 1,
        aId: this.defender, bId: this.queue[0], decider: this.queue.length === 1,
      };
    }
    if (this.stage === 'SEMI') {
      const i = this.semiWinners.length;
      return { kind: 'SEMI', roundNo: 0, index: i + 1, total: 2, aId: this.roundWinners[i * 2], bId: this.roundWinners[i * 2 + 1], decider: false };
    }
    if (this.stage === 'FINAL') {
      const [aId, bId] = this.finalists();
      return { kind: 'FINAL', roundNo: 0, index: 1, total: 1, aId, bId, decider: false };
    }
    return null;
  }

  finalists() {
    return this.rounds === 2 ? [this.roundWinners[0], this.roundWinners[1]] : [this.semiWinners[0], this.semiWinners[1]];
  }

  /**
   * Bilježi rezultat tekuće borbe i pomjera turnir.
   * @returns {{roundEnded:boolean, roundNo:number, roundWinnerId:string|null, nextStage:'SAME'|'ROUND'|'SEMIS'|'FINAL'|'DONE'}}
   */
  recordResult(winnerId) {
    if (this.stage === 'ROUND') {
      this.defender = winnerId; // pobjednik ostaje – ista majica
      this.queue.shift();
      this.battleIndex += 1;
      if (this.queue.length > 0) return { roundEnded: false, roundNo: this.roundNo, roundWinnerId: null, nextStage: 'SAME' };

      const endedRound = this.roundNo;
      this.roundWinners.push(winnerId);
      let nextStage;
      if (endedRound < this.rounds) { this.beginRound(endedRound); nextStage = 'ROUND'; }
      else if (this.rounds === 2) { this.stage = 'FINAL'; nextStage = 'FINAL'; }
      else { this.stage = 'SEMI'; nextStage = 'SEMIS'; }
      return { roundEnded: true, roundNo: endedRound, roundWinnerId: winnerId, nextStage };
    }
    if (this.stage === 'SEMI') {
      this.semiWinners.push(winnerId);
      if (this.semiWinners.length < 2) return { roundEnded: false, roundNo: 0, roundWinnerId: null, nextStage: 'SAME' };
      this.stage = 'FINAL';
      return { roundEnded: false, roundNo: 0, roundWinnerId: null, nextStage: 'FINAL' };
    }
    if (this.stage === 'FINAL') {
      this.finalWinner = winnerId;
      this.stage = 'DONE';
      return { roundEnded: false, roundNo: 0, roundWinnerId: null, nextStage: 'DONE' };
    }
    throw new Error('Turnir je već završen.');
  }

  /** Podaci za prikaz turnirske tabele (samo ID-evi majica). */
  bracket() {
    const rw = this.roundWinners;
    const semis = this.rounds === 4
      ? [0, 1].map((i) => ({ aId: rw[i * 2] || null, bId: rw[i * 2 + 1] || null, winnerId: this.semiWinners[i] || null }))
      : [];
    const [fa, fb] = this.rounds === 2 ? [rw[0], rw[1]] : [this.semiWinners[0], this.semiWinners[1]];
    return {
      rounds: this.groups.map((shirtIds, i) => ({
        no: i + 1, shirtIds, winnerId: rw[i] || null, active: this.stage === 'ROUND' && this.roundNo === i + 1,
      })),
      semis,
      final: { aId: fa || null, bId: fb || null, winnerId: this.finalWinner },
      championId: this.finalWinner,
    };
  }
}

module.exports = { Tournament };
