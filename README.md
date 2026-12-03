# DRAW RATIO

Multiplayer party igra crtanja i pogađanja omjera za 2–5 igrača. Napravljena je pomoću Node.js, HTML/CSS/JavaScript i WebSocket tehnologije.

## Lokalno pokretanje

Potrebno je instalirati Node.js 20 ili noviji (preporuka: Node.js 22).

```bash
npm install
npm start
```

Otvori `http://localhost:3000`. Na Windowsu možeš pokrenuti i `Pokreni.bat`.

## Objavljivanje na GitHub + Render

1. Napravi novi GitHub repository.
2. Postavi **sadržaj ovog foldera** direktno u repository (ne dodatni ZIP folder).
3. Nemoj uploadovati `node_modules`; Render instalira pakete iz `package-lock.json`.
4. Na Renderu izaberi **New → Web Service** i poveži GitHub repository.
5. Koristi ove postavke:
   - Runtime: `Node`
   - Build Command: `npm ci`
   - Start Command: `npm start`
   - Health Check Path: `/healthz`
6. Pokreni deployment i otvori Render URL.

U repozitoriju je `render.yaml` s istim postavkama. Render automatski dodjeljuje port kroz `PORT` varijablu. Igra koristi `wss://` kada je otvorena preko HTTPS-a, tako da WebSocket ne traži zaseban servis ili ručno podešavanje URL-a.

## Važno za multiplayer

- Server upravlja sobama, igračima, zadacima, tajmerima, odgovorima i bodovima.
- Roomovi i aktivne partije trenutno se čuvaju u memoriji servera.
- Ako se Render servis restartuje ili redeploya, aktivne partije i roomovi se brišu. Za trenutnu verziju nije potrebna baza podataka.
- Besplatni Render servis može se uspavati nakon perioda neaktivnosti; prvi ulazak nakon toga može potrajati.
- Sve igrače treba usmjeriti na isti Render URL.

## Struktura

- `server.js` – HTTP server, WebSocket, roomovi, stanje igre, tajmeri i bodovanje.
- `data/words.json` – baza pojmova i kategorija.
- `public/` – korisnički interfejs, crtanje, muzika i stilovi.
- `render.yaml` – Render Blueprint konfiguracija.
- `start.js` / `Pokreni.bat` – opcionalno lokalno pokretanje.

## Bodovanje

- Tačna dominantna riječ: **+100**.
- Bonus za procenat, samo ako je riječ tačna: `max(0, 200 − 14 × razlika)`.
- Crtač dobija **+50** za svaki tačan pogodak dominantne riječi.
