'use strict';
// Tekstualni sadržaj igre: rezervni slogani, teme i komentatorske rečenice.

// Koriste se samo kada igrači ne napišu dovoljno slogana za sve majice (autor = "KUĆA", bez nagrade).
const HOUSE_SLOGANS = [
  'MOJ MOZAK RADI NA PROBNOM PERIODU', 'JA SAM RAZLOG ZAŠTO POSTOJE UPUTSTVA', 'KAFA PRVO, PANIKA POSLIJE',
  'NISAM LIJEN, U MODU ŠTEDNJE SAM', 'SVE JE POD KONTROLOM (NIJE)', 'ODGOVARAM SAMO NA ZVUK HRANE',
  'DANAS SAM SAMO POZADINA', 'FIZIČKI SAM OVDJE', 'POGREŠAN PLAN, ISTA HRABROST', 'TREBA MI ODMOR OD ODMORA',
  'NE GURAJ, ČEKAM ŠTA ĆE SE DESITI', 'VOLIM PONEDJELJKE (LAŽEM)', 'IMAM PLAN. NE VALJA, ALI IMAM',
  'ŠUTIM, ALI U SEBI VIČEM', 'DOBRO JE DOK JE NEKO DRUGI KRIV', 'NA DIJETI SAM OD SALATE',
  'NISAM KASNIO, VI STE RANO DOŠLI', 'TAJNI SAM AGENT, ALI ZABORAVIO SAM ŠIFRU', 'SPAVAM, DAKLE POSTOJIM',
  'POSLJEDNJI PUT SAM BIO RANO 2014.', 'POGLEDAJ ME, SVE SAM RADIO NAPOLA', 'MOJA OMILJENA FAZA JE DORUČAK',
  'OVO JE MOJA ZVANIČNA MAJICA ZA SASTANKE', 'NE ZNAM ŠTA RADIM, ALI RADIM TO BRZO', 'SAMO JOŠ JEDNA EPIZODA',
  'MAMA KAŽE DA SAM POSEBAN', 'OVA MAJICA NIJE PRALA RUKE', 'NEMA PROBLEMA, SAMO IZAZOVA I PANIKE',
  'NOSIM OVO DA BI ME NEKO PITAO ZAŠTO', 'NISAM SIGURAN, ALI ZVUČI KAO PLAN', 'PRIJE JE SVE BILO BOLJE, OSIM WI-FI',
  'DANAS NIJE DAN ZA ODLUKE', 'MOJA SUPERSILA JE ODGAĐANJE',
];

// Neobavezne teme-inspiracije; prikazuju se kao savjet, igrač ih ne mora slijediti.
const SLOGAN_THEMES = [
  'Šta bi tvoj šef napisao na majicu?', 'Najgori savjet svih vremena', 'Moto lijenog superheroja',
  'Šta bi napisala tvoja mačka?', 'Natpis koji se nosi na prvom sastanku', 'Pozdrav iz parka u 7 ujutro',
  'Šta piše na majici čovjeka koji nikad ne žuri?', 'Reklama za nepostojeći proizvod', 'Prijetnja izrečena vrlo ljubazno',
  'Moto čovjeka koji je sve izgubio osim samopouzdanja', 'Šta bi pisalo na majici tvog frižidera?',
];

const DRAW_PROMPTS = [
  'Ljutiti toster', 'Mačka na traktoru', 'Tužni astronaut jede supu', 'Pas u odijelu na sastanku',
  'Riba na biciklu', 'Šef-patka', 'Duh koji se plaši ljudi', 'Robot koji peče ćevape', 'Medvjed na odmoru',
  'Krompir sa superkrilima', 'Sunce nosi naočale', 'Džinovski golub u gradu',
];

// Komentatorske rečenice, grupisane po situaciji. Bira ih server bez ponavljanja unutar jedne igre.
const COMMENTARY = {
  generic: [
    'PUBLIKA JOŠ UVIJEK NIJE SIGURNA ŠTA JE VIDJELA.', 'DIZAJN JE UPITAN. REZULTATI NISU.',
    'JOŠ JEDNA MAJICA JE POSTALA PROBLEM ZA DRUŠTVO.', 'KRITIČARI SU ZBUNJENI. NARODU SE SVIDJELO.',
    'MODNA POLICIJA JE OBAVIJEŠTENA.', 'UKUS JE SUBJEKTIVAN. POBJEDA NIJE.', 'UMJETNOST NIJE MRTVA, SAMO JE ČUDNA.',
    'SUDIJE SU ZAPISALE: „HM.”', 'JEDNA MAJICA ODLAZI, DRUGA ODNOSI SLAVU.', 'ISTORIJA ĆE ZABORAVITI. MI NEĆEMO.',
    'NIKO NIJE TRAŽIO OVAKAV ISHOD, ALI EVO GA.',
  ],
  streak2: [
    'DVIJE POBJEDE. TO VIŠE NIJE SLUČAJNOST.', 'MAJICA SE ZAGRIJAVA.', 'NIZ POČINJE. KONKURENCIJA SE ZNOJI.',
    'HOT STREAK JE ZVANIČNO ZAPALJEN.', 'OVA MAJICA NE ŽELI KUĆI.', 'DRUGA POBJEDA ZAREDOM. PRVI ZNAKOVI ARROGANCIJE.',
  ],
  streak3: [
    'TRI POBJEDE. NULA SRAMA.', 'OVA MAJICA ODBIJA DA UMRE.', 'NIKO JE VIŠE NE ZNA ZAUSTAVITI.',
    'LEGENDA U PRANJU NA 40.', 'OVO VIŠE NIJE MODA, OVO JE POKRET.', 'KOMENTATOR JE OSTAO BEZ RIJEČI. (LAŽE.)',
    'ZAKON JE JASAN: OVA MAJICA IMA SVE.', 'NIZ KOJI SE PRIČA UNUCIMA.',
  ],
  close: [
    'GLASOVI SU BILI TANKI KAO KONAC NA MAJICI.', 'ZA DLAKU. ILI ZA KONAC.', 'BLIŽE NEGO ŠTO JE ZDRAVO.',
    'SKORO REMI. SKORO.', 'PUBLIKA JE PODIJELJENA KAO RAČUN U RESTORANU.',
  ],
  landslide: [
    'PREGAZILA JE KONKURENCIJU.', 'NIJE BILO NI RASPRAVE.', 'JEDNOGLASNO. ČAK SU SE I KRITIČARI ZAČUDILI.',
    'RAZLIKA SE VIDI I BEZ NAOČALA.', 'JEDNOSTRANO KAO PRODAJNA PONUDA.',
  ],
  tie: [
    'IZJEDNAČENO — ODLUČUJU PRAVILA.', 'PUBLIKA SE NE MOŽE DOGOVORITI, PRAVILA MOGU.',
    'KAD LJUDI NE ODLUČE, PRAVILNIK ODLUČI.', 'REMI NA TERENU, ODLUKA NA PAPIRU.',
  ],
  noVotes: [
    'NIKO NIJE GLASAO. PRAVILA PREUZIMAJU.', 'PUBLIKA JE OTIŠLA PO UŠTIPKE.', 'TIŠINA U SALI. ODLUKU DONOSI ZAKON.',
  ],
  streakEnded: [
    'NIZ JE PREKINUT. MAJICA ODLAZI U ISTORIJU.', 'SVE JEDNOM DOĐE KRAJ, ČAK I MODI.',
    'PAD S VRHA. PRANJE NA 90.', 'HOT STREAK JE OFFLINE.', 'KRALJ JE SMIJENJEN.',
  ],
  final: [
    'VELIKO FINALE. SAMO JEDNA MAJICA SMIJE OSTATI.', 'SVE SE SVODI NA OVO.',
    'NARODE, ZADRŽITE DAH I SLOGAN.', 'TRENUTAK KOJI ĆETE PRIČATI UNUCIMA.',
  ],
  champion: [
    'ŠAMPION JE KRUNISAN. OVA MAJICA VIŠE NIKAD NEĆE BITI OPRANA.', 'NOVI ŠEF MODNE SCENE. FORMALNO I NEFORMALNO.',
    'PRIJATELJI, SVJEDOČILI STE ISTORIJI.',
  ],
};

module.exports = { HOUSE_SLOGANS, SLOGAN_THEMES, DRAW_PROMPTS, COMMENTARY };
