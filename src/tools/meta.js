// Metadatos (tipo exiftool) + análisis de estructura PNG/JPEG/GIF/PDF.
import exifr from 'exifr';
import { latin1, crc32, inflate, detectType, fmtSize, hexOff } from './common.js';

const u32be = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

function fmtVal(v) {
  if (v == null) return '';
  if (v instanceof Date) return isNaN(v) ? String(v) : v.toISOString().replace('T', ' ').replace('.000Z', ' UTC');
  if (v instanceof Uint8Array || ArrayBuffer.isView(v)) return `[${v.length} bytes] ` + latin1(v.subarray ? v.subarray(0, 64) : []).replace(/[^\x20-\x7e]/g, '.');
  if (Array.isArray(v)) return v.length > 16 ? `[${v.slice(0, 16).join(', ')}, …] (${v.length})` : v.map(fmtVal).join(', ');
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 600);
  return String(v);
}

export async function analyze(bytes, name) {
  const sections = [];
  const type = detectType(bytes);
  sections.push({ title: 'Archivo', rows: [['Nombre', name], ['Tamaño', `${fmtSize(bytes.length)} (${bytes.length} bytes)`], ['Tipo detectado', type.name]] });

  try {
    const ex = await exifr.parse(bytes, { tiff: true, exif: true, gps: true, iptc: true, xmp: true, icc: true, jfif: true, ihdr: true, interop: true, makerNote: false, userComment: true, mergeOutput: false, translateValues: true, multiSegment: true });
    if (ex) {
      for (const [grp, obj] of Object.entries(ex)) {
        if (!obj || typeof obj !== 'object') continue;
        const rows = Object.entries(obj).filter(([k]) => k !== 'xmlns').map(([k, v]) => [k, fmtVal(v)]);
        if (rows.length) sections.push({ title: grp.toUpperCase(), rows });
      }
      if (ex.gps?.latitude != null) {
        const { latitude: la, longitude: lo } = ex.gps;
        sections.push({ title: 'Ubicación GPS', rows: [['Coordenadas', `${la}, ${lo}`], ['Mapa', `https://www.openstreetmap.org/?mlat=${la}&mlon=${lo}#map=17/${la}/${lo}`]], highlight: true });
      }
    }
  } catch (e) { /* formato no soportado por exifr */ }

  if (type.ext === 'png') sections.push(...(await pngInfo(bytes)));
  if (type.ext === 'jpg') sections.push(jpegInfo(bytes));
  if (type.ext === 'gif') sections.push(gifInfo(bytes));
  if (type.ext === 'pdf') sections.push(pdfInfo(bytes));
  return sections;
}

// ---- PNG
export function pngChunks(b) {
  const chunks = []; let p = 8;
  while (p + 12 <= b.length) {
    const len = u32be(b, p); const t = latin1(b.subarray(p + 4, p + 8));
    if (!/^[A-Za-z]{4}$/.test(t) || p + 12 + len > b.length) { chunks.push({ off: p, type: '??', len, broken: true }); break; }
    const crc = u32be(b, p + 8 + len);
    const calc = crc32(b.subarray(p + 4, p + 8 + len));
    chunks.push({ off: p, type: t, len, crc, crcOk: crc === calc, data: b.subarray(p + 8, p + 8 + len) });
    p += 12 + len;
    if (t === 'IEND') break;
  }
  return { chunks, end: p };
}

async function pngInfo(b) {
  const out = [];
  const { chunks, end } = pngChunks(b);
  const rows = chunks.map((c) => [`${hexOff(c.off)} ${c.type}`, `${c.len} bytes${c.broken ? ' [roto]' : c.crcOk ? '' : ' [CRC INCORRECTO]'}`]);
  const warn = [];
  if (chunks.some((c) => c.crcOk === false)) warn.push('Hay chunks con CRC incorrecto. Si es IHDR, probablemente cambiaron ancho/alto: usa "Arreglar dimensiones".');
  if (end < b.length) warn.push(`Hay ${b.length - end} bytes DESPUÉS de IEND (offset ${hexOff(end)}). Revisa en "Binwalk".`);
  const ihdr = chunks.find((c) => c.type === 'IHDR');
  if (ihdr) {
    const d = ihdr.data;
    rows.unshift(['Dimensiones', `${u32be(d, 0)} × ${u32be(d, 4)}`], ['Bits / tipo de color', `${d[8]} / ${['Gris', '', 'RGB', 'Paleta', 'Gris+Alfa', '', 'RGBA'][d[9]] || d[9]}`], ['Entrelazado', d[12] ? 'Adam7' : 'No']);
  }
  out.push({ title: 'Estructura PNG', rows, warn, pngFix: ihdr && !ihdr.crcOk });
  const text = [];
  for (const c of chunks) {
    try {
      if (c.type === 'tEXt') { const z = c.data.indexOf(0); text.push([latin1(c.data.subarray(0, z)), latin1(c.data.subarray(z + 1))]); }
      if (c.type === 'zTXt') { const z = c.data.indexOf(0); text.push([latin1(c.data.subarray(0, z)) + ' (zTXt)', new TextDecoder().decode(await inflate(c.data.subarray(z + 2)))]); }
      if (c.type === 'iTXt') {
        const z = c.data.indexOf(0); const comp = c.data[z + 1];
        let q = z + 3; q = c.data.indexOf(0, q) + 1; q = c.data.indexOf(0, q) + 1;
        const raw = c.data.subarray(q);
        text.push([latin1(c.data.subarray(0, z)) + ' (iTXt)', new TextDecoder().decode(comp ? await inflate(raw) : raw)]);
      }
    } catch (e) { text.push([c.type, '(error al decodificar)']); }
  }
  if (text.length) out.push({ title: 'Texto en PNG (tEXt/zTXt/iTXt)', rows: text, highlight: true });
  return out;
}

// Busca ancho/alto reales que coincidan con el CRC del IHDR (truco clásico de CTF).
export function pngFixDims(b) {
  const { chunks } = pngChunks(b);
  const ihdr = chunks.find((c) => c.type === 'IHDR');
  if (!ihdr) return null;
  const buf = b.slice(ihdr.off + 4, ihdr.off + 8 + 13);
  const dv = new DataView(buf.buffer);
  const target = ihdr.crc;
  const w0 = dv.getUint32(4), h0 = dv.getUint32(8);
  const tryWH = (w, h) => { dv.setUint32(4, w); dv.setUint32(8, h); return crc32(buf) === target; };
  let hit = null;
  for (let h = 1; h <= 16384 && !hit; h++) if (tryWH(w0, h)) hit = [w0, h];
  for (let w = 1; w <= 16384 && !hit; w++) if (tryWH(w, h0)) hit = [w, h0];
  for (let w = 1; w <= 3000 && !hit; w++) for (let h = 1; h <= 3000; h++) if (tryWH(w, h)) { hit = [w, h]; break; }
  if (!hit) return null;
  const fixed = b.slice();
  const fdv = new DataView(fixed.buffer);
  fdv.setUint32(ihdr.off + 8, hit[0]); fdv.setUint32(ihdr.off + 12, hit[1]);
  return { width: hit[0], height: hit[1], orig: [w0, h0], bytes: fixed };
}

// ---- JPEG
function jpegInfo(b) {
  const rows = []; let i = 2; const warn = [];
  const names = { 0xc0: 'SOF0 (baseline)', 0xc2: 'SOF2 (progresivo)', 0xc4: 'DHT', 0xdb: 'DQT', 0xdd: 'DRI', 0xda: 'SOS', 0xfe: 'COM (comentario)' };
  while (i < b.length - 3) {
    if (b[i] !== 0xff) { warn.push(`Estructura rota en ${hexOff(i)}`); break; }
    const m = b[i + 1];
    if (m === 0xd9) { rows.push([`${hexOff(i)} EOI`, 'fin de imagen']); i += 2; break; }
    if (m === 0xff) { i++; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    const seg = b.subarray(i + 4, i + 2 + len);
    let name = names[m] || (m >= 0xe0 && m <= 0xef ? `APP${m - 0xe0}` : `0xFF${m.toString(16).toUpperCase()}`);
    let info = `${len} bytes`;
    if (m >= 0xe0 && m <= 0xef) info += ` — ${latin1(seg.subarray(0, 30)).split('\0')[0]}`;
    if (m === 0xfe) info = latin1(seg);
    if (m === 0xc0 || m === 0xc2) info += ` — ${(seg[3] << 8) | seg[4]}×${(seg[1] << 8) | seg[2]}`;
    rows.push([`${hexOff(i)} ${name}`, info]);
    if (m === 0xda) {
      let j = i + 2 + len;
      while (j < b.length - 1 && !(b[j] === 0xff && b[j + 1] === 0xd9)) j++;
      rows.push([`${hexOff(i + 2 + len)} datos`, `${j - i - 2 - len} bytes comprimidos`]);
      i = j; continue;
    }
    i += 2 + len;
  }
  if (i < b.length) warn.push(`Hay ${b.length - i} bytes después del EOI (offset ${hexOff(i)}). Revisa en "Binwalk".`);
  return { title: 'Estructura JPEG', rows, warn };
}

function gifInfo(b) {
  const rows = [['Dimensiones', `${b[6] | (b[7] << 8)} × ${b[8] | (b[9] << 8)}`]];
  let frames = 0; let i = 13; const flags = b[10];
  if (flags & 0x80) i += 3 * (1 << ((flags & 7) + 1));
  const blocks = () => { const parts = []; while (i < b.length && b[i] !== 0) { parts.push(b.subarray(i + 1, i + 1 + b[i])); i += b[i] + 1; } i++; return parts; };
  while (i < b.length) {
    const t = b[i];
    if (t === 0x3b) { i++; break; }
    if (t === 0x21) {
      const label = b[i + 1]; i += 2; const parts = blocks();
      if (label === 0xfe) rows.push(['Comentario', parts.map(latin1).join('')]);
      if (label === 0xff) rows.push(['Extensión de aplicación', latin1(parts[0] || new Uint8Array())]);
      continue;
    }
    if (t === 0x2c) { frames++; const f = b[i + 9]; i += 10; if (f & 0x80) i += 3 * (1 << ((f & 7) + 1)); i++; blocks(); continue; }
    break;
  }
  rows.push(['Fotogramas', String(frames)]);
  const warn = i < b.length ? [`Hay ${b.length - i} bytes después del final del GIF.`] : [];
  if (frames > 1) warn.push('GIF animado: revisa cada fotograma (puede haber info en frames sueltos).');
  return { title: 'Estructura GIF', rows, warn };
}

function pdfInfo(b) {
  const s = latin1(b);
  const rows = [];
  for (const k of ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate']) {
    const m = s.match(new RegExp('/' + k + '\\s*\\(((?:\\\\.|[^\\\\)])*)\\)'));
    if (m) rows.push([k, m[1]]);
  }
  const count = (re) => (s.match(re) || []).length;
  rows.push(['Objetos', String(count(/\d+\s+\d+\s+obj/g))], ['Páginas', String(count(/\/Type\s*\/Page[^s]/g))], ['Streams', String(count(/stream\r?\n/g))], ['Revisiones (%%EOF)', String(count(/%%EOF/g))]);
  const warn = [];
  if (/\/JavaScript|\/JS\b/.test(s)) warn.push('Contiene JavaScript (/JS).');
  if (/\/EmbeddedFile/.test(s)) warn.push('Contiene archivos embebidos (/EmbeddedFile).');
  if (/\/Encrypt/.test(s)) warn.push('PDF cifrado (/Encrypt).');
  if (count(/%%EOF/g) > 1) warn.push('Varias revisiones: puede haber contenido "borrado" en versiones anteriores.');
  return { title: 'Estructura PDF', rows, warn };
}
