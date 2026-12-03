# SHIRT HAPPENS

Online multiplayer party igra (3–10 igrača): pišeš slogane, crtaš, majice se bore, publika glasa, a pobjednička majica ostaje u igri (Hot Streak).

Server je autoritativan (Node.js + Express + Socket.IO), a klijent je vanilla JavaScript + Canvas.

## Objavljivanje na GitHub + Render

Projekat je spreman za GitHub i Render. U repozitoriju **ne treba** biti `node_modules` — Render instalira pakete tokom builda.

### Opcija A: Render Blueprint

Uploadaj sadržaj ovog ZIP-a u GitHub repozitorij, zatim na Renderu izaberi **New + → Blueprint** i poveži taj repozitorij. Render će pročitati `render.yaml`.

### Opcija B: ručno kreiranje Web Service-a

U Renderu izaberi **New + → Web Service**, poveži GitHub repozitorij i postavi:

| Postavka | Vrijednost |
|---|---|
| Environment | Node |
| Build Command | `npm install` |
| Start Command | `npm start` |
| Health Check Path | `/health` |

Render automatski dodjeljuje `PORT` varijablu. Server sluša taj port; nije potrebno ručno postavljati port niti mijenjati kod.

Nakon deploya otvori Render URL. Jedan igrač napravi sobu, a ostali se pridruže kodom ili linkom iz lobbyja.

**Važno za multiplayer:** koristi jedan aktivan Render Web Service/instance za ovu verziju. Stanje soba i igrača trenutno se čuva u memoriji procesa; više instanci ili restart/deploy servera neće dijeliti niti trajno sačuvati aktivne sobe. To je postojeći način rada igre, nije zamijenjen bazom podataka.

Na besplatnom Render planu servis se može uspavati nakon perioda neaktivnosti. Prvi naredni dolazak može potrajati dok se servis ponovo pokrene.

## Lokalno pokretanje i testiranje

```bash
npm install
npm start
```

Otvori `http://localhost:3000`.

Pokretanje testova:

```bash
npm test
```

## Struktura projekta

- `server.js` — Express, HTTP, Socket.IO i `/health`
- `server/` — sobe, faze igre, turnir, bodovanje, ekonomija, validacija i Socket.IO događaji
- `public/` — frontend, stilovi, fontovi, slike i zvuk
- `test/` — integracijski testovi igre, lobbyja i vlasništva majica
- `render.yaml` — Render Blueprint konfiguracija

## Gdje mijenjati igru

- `server/config.js` — trajanja faza, limiti slogana/crteža, nagrade i pravila turnira
- `server/content.js` — rezervni slogani, teme i komentatorske rečenice
- `public/js/icons.js` — vizuelne ikone igrača
- `public/assets/` — lokalni fontovi, slike i muzika
- `public/css/` — izgled i responzivni stilovi

## Pravila ukratko

Slogani (podesivo, do 8 po igraču, +20 INK) → crteži (podesivo, do 5 po igraču, +30 INK) → studio (izbor slogana/crteža/fonta) → turnir.

Svaki igrač dobije jednu majicu po kreativnoj rundi. Glavna runda se igra kao eliminacijski niz: majica pobjednik ostaje, Hot Streak raste, a poražene majice ispadaju. Format od 2 runde završava finalom; format od 4 runde uključuje polufinala i finale.

Svi igrači mogu glasati, uključujući vlasnike majica i autore slogana/crteža. Izjednačenje vodi u kratko ponovno glasanje, a zatim se primjenjuju postojeća pravila razrješenja.
