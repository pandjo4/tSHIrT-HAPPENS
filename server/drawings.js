'use strict';
// Validacija crteža: data URL → PNG. Server ne vjeruje klijentu: provjerava format, veličinu, dimenzije
// i da crtež nije prazan (dekompresuje piksele; bez ijednog piksela je prazan).

const zlib = require('zlib');
const config = require('./config');
const { GameError } = require('./util');

const PREFIX = 'data:image/png;base64,';
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const bad = (msg = 'Crtež nije u ispravnom formatu.') => new GameError('BAD_IMAGE', msg);

function parsePng(buf) {
  if (buf.length < 45 || !buf.subarray(0, 8).equals(SIGNATURE)) throw bad();
  let offset = 8;
  let header = null;
  const idat = [];
  let sawEnd = false;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('latin1', offset + 4, offset + 8);
    const dataStart = offset + 8;
    if (length > buf.length || dataStart + length + 4 > buf.length) throw bad();
    const data = buf.subarray(dataStart, dataStart + length);
    if (!header) {
      if (type !== 'IHDR' || length !== 13) throw bad();
      header = {
        width: data.readUInt32BE(0), height: data.readUInt32BE(4),
        bitDepth: data[8], colorType: data[9], interlace: data[12],
      };
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') { sawEnd = true; break; }
    offset = dataStart + length + 4; // + CRC (ne provjeravamo ga)
  }
  if (!header || !sawEnd || !idat.length) throw bad();
  return { header, idat: Buffer.concat(idat) };
}

/** @returns {{ png: Buffer, width: number, height: number }} */
function validateDrawing(dataUrl) {
  const cfg = config.DRAWING;
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(PREFIX)) throw bad();
  const b64 = dataUrl.slice(PREFIX.length);
  if (b64.length > Math.ceil((cfg.maxBytes * 4) / 3) + 8) {
    throw new GameError('IMAGE_TOO_LARGE', 'Crtež je prevelik. Pokušaj jednostavniji crtež.');
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw bad();
  const png = Buffer.from(b64, 'base64');
  if (png.length > cfg.maxBytes) throw new GameError('IMAGE_TOO_LARGE', 'Crtež je prevelik. Pokušaj jednostavniji crtež.');

  const { header, idat } = parsePng(png);
  const { width, height, bitDepth, colorType, interlace } = header;
  if (width < cfg.minSidePx || height < cfg.minSidePx || width > cfg.maxSidePx || height > cfg.maxSidePx) throw bad('Neispravne dimenzije crteža.');
  // Samo PNG-ovi s alfa kanalom (kakve pravi canvas): RGBA ili siva+alfa, 8 bita, bez interlacinga.
  const channels = colorType === 6 ? 4 : colorType === 4 ? 2 : 0;
  if (!channels || bitDepth !== 8 || interlace !== 0) throw bad('Nepodržan PNG format.');

  const rowBytes = 1 + width * channels;
  let raw;
  try {
    raw = zlib.inflateSync(idat, { maxOutputLength: height * rowBytes + 64 });
  } catch {
    throw bad();
  }
  if (raw.length !== height * rowBytes) throw bad();

  // Prazan crtež: svi pikseli (bez bajta filtera na početku reda) su nula.
  let hasInk = false;
  for (let y = 0; y < height && !hasInk; y++) {
    const row = raw.subarray(y * rowBytes + 1, (y + 1) * rowBytes);
    for (let i = 0; i < row.length; i++) {
      if (row[i] !== 0) { hasInk = true; break; }
    }
  }
  if (!hasInk) throw new GameError('EMPTY_DRAWING', 'Crtež je prazan. Nacrtaj nešto prije slanja.');
  return { png, width, height };
}

module.exports = { validateDrawing };
