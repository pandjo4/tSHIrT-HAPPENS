'use strict';
// Jedino mjesto za konfiguraciju. Vrijednosti se mogu nadjačati env varijablama (korisno za testove).

const num = (name, fallback) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

const baseConfig = {
  PORT: num('PORT', 3000),

  // Igrači i sobe
  MIN_PLAYERS: 3,
  MAX_PLAYERS: 10,
  ROOM_CODE_LENGTH: 6,
  // Bez zbunjujućih znakova: nema I, L, O, 0, 1
  ROOM_CODE_ALPHABET: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
  NAME_MAX_LENGTH: 16,
  // Mora odgovarati ID-evima u public/js/icons.js
  ICON_IDS: Object.freeze(['plunger', 'cone', 'stapler', 'can', 'duck', 'bin', 'vacuum', 'spider']),

  // Turnir: broj glavnih rundi koje host može izabrati
  ROUNDS_OPTIONS: Object.freeze([2, 4]),
  DEFAULT_ROUNDS: 2,

  // Veza i reconnect
  LOBBY_REMOVE_GRACE_MS: num('LOBBY_REMOVE_GRACE_MS', 30 * 1000), // koliko lobby čeka prekinutog igrača prije uklanjanja
  HOST_GRACE_MS: num('HOST_GRACE_MS', 20 * 1000),                  // koliko se čeka host prije prenosa uloge
  EMPTY_ROOM_TTL_MS: 10 * 60 * 1000,                               // soba bez ijednog povezanog igrača
  IDLE_ROOM_TTL_MS: 3 * 60 * 60 * 1000,                            // soba bez ikakve aktivnosti
  CLEANUP_INTERVAL_MS: 30 * 1000,

  // Zaštita od spama (po socketu)
  RATE_LIMIT_MAX: 30,
  RATE_LIMIT_WINDOW_MS: 1000,

  // Faktor skaliranja svih timera (1 = normalno; testovi koriste npr. 0.04)
  TIMER_SCALE: num('TIMER_SCALE', 1),

  // Slogani
  SLOGAN: Object.freeze({ durationMs: 60 * 1000, maxPerPlayer: 8, minLength: 2, maxLength: 100, reward: 20 }),

  // Crteži (PNG s transparentnom pozadinom, šalje se kao data URL)
  DRAWING: Object.freeze({
    durationMs: 90 * 1000, maxPerPlayer: 5, reward: 30,
    maxBytes: 250 * 1024, minSidePx: 64, maxSidePx: 1200,
  }),

  // Broj majica u svakoj kreativnoj rundi određuje se brojem igrača u sobi.
  FONTS: Object.freeze(['display', 'hand', 'comic']),
  FABRICS: Object.freeze(['#f4efe6', '#dbe7ff', '#ffe0ee', '#e0f5e3', '#fff3c4', '#e8e0ff', '#ffd9c2', '#d9f4f4']),

  // Trajanje faza (ms)
  TIMINGS: Object.freeze({
    studio: 25 * 1000, roundIntro: 3500, battleIntro: 3500, voting: 25 * 1000, tieBreak: 12 * 1000,
    battleResults: 7500, roundResults: 6500, stageIntro: 5500,
  }),

  // Ekonomija (INK) – sve se računa i isplaćuje isključivo na serveru
  ECONOMY: Object.freeze({
    winRewards: Object.freeze({ normal: 100, roundFinal: 200, semi: 200, final: 500 }),
    streakBonus: Object.freeze({ 2: 50, 3: 100, 4: 150 }), // 4 vrijedi i za duže nizove
    authorBonus: 25,   // jednom po majici, za autora slogana i za autora crteža
    voteReward: 10,    // učešće u borbi (valjan glas)
  }),

  // Najveći dozvoljeni Socket.IO paket (crteži će se slati kao komprimirani PNG/JPEG)
  SOCKET_MAX_BUFFER_BYTES: 1e6,
};

/** Skalira trajanje faze (TIMER_SCALE); minimum 250 ms da testovi ostanu stabilni. */
baseConfig.scaleTime = (ms) => (baseConfig.TIMER_SCALE === 1 ? ms : Math.max(250, Math.round(ms * baseConfig.TIMER_SCALE)));

module.exports = Object.freeze(baseConfig);
