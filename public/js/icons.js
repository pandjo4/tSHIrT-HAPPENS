// 8 ikona igrača. Slike su u public/assets/icons/ (file). ID-evi moraju odgovarati ICON_IDS u server/config.js.
// Ako se slika ne učita, prikazuje se obojeni krug s prvim slovom naziva.

export const ICONS = {
  plunger: { label: 'Čistač', file: 'icon1.jpg', bg: '#8a6bff55' },
  cone: { label: 'Stožac', file: 'icon2.jpg', bg: '#ff8a1f55' },
  stapler: { label: 'Heftalica', file: 'icon3.jpg', bg: '#b44dff55' },
  can: { label: 'Limenka', file: 'icon4.jpg', bg: '#e6394655' },
  duck: { label: 'Patkica', file: 'icon5.jpg', bg: '#ffd60a55' },
  bin: { label: 'Kanta', file: 'icon6.jpg', bg: '#2ecc7155' },
  vacuum: { label: 'Usisivač', file: 'icon7.jpg', bg: '#5ac8fa55' },
  spider: { label: 'Metlopauk', file: 'icon8.jpg', bg: '#8b5a2b77' },
};

export const ICON_IDS = Object.keys(ICONS);
