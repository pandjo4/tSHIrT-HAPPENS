'use strict';
const crypto = require('crypto');

/** Greška koja se smije poslati klijentu (šifra + poruka na bosanskom). */
class GameError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'GameError';
    this.code = code;
  }
}

function randomId(bytes = 8) {
  return crypto.randomBytes(bytes).toString('hex');
}

function randomCode(length, alphabet) {
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}

/** Fisher-Yates s kriptografskim random-om; vraća novi niz. */
function shuffle(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pickOne(items) {
  return items[crypto.randomInt(items.length)];
}

/**
 * Čisti korisnički tekst: normalizira Unicode, spaja razmake, uklanja kontrolne i nevidljive znakove.
 * HTML se ovdje ne briše – klijent tekst uvijek prikazuje preko textContent.
 */
function cleanText(input, maxLength) {
  if (typeof input !== 'string') return '';
  return input
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF]/g, '')
    .trim()
    .slice(0, maxLength)
    .trim();
}

/** Poređenje tajni u konstantnom vremenu. */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/** Jednostavan klizni prozor: najviše `max` zahtjeva u `windowMs` po ključu. */
class RateLimiter {
  constructor({ max, windowMs }) {
    this.max = max;
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  allow(key) {
    const now = Date.now();
    const recent = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  forget(key) {
    this.hits.delete(key);
  }
}

module.exports = { GameError, randomId, randomCode, shuffle, pickOne, cleanText, safeEqual, RateLimiter };
