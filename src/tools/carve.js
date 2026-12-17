// Escaneo de firmas embebidas (tipo binwalk), cálculo de fin de archivo y parser ZIP.
import { latin1, inflate } from './common.js';

const u16le = (b, o) => b[o] | (b[o + 1] << 8);
const u32le = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u32be = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

function indexOf(b, sig, from = 0, to = b.length) {
  const f = sig[0], n = sig.length;
  for (let i = from; i <= to - n; i++) {
    if (b[i] !== f) continue;
    let j = 1; while (j < n && b[i + j] === sig[j]) j++;
    if (j === n) return i;
  }
  return -1;
}
function lastIndexOf(b, sig, from = b.length - sig.length) {
  for (let i = from; i >= 0; i--) { let j = 0; while (j < sig.length && b[i + j] === sig[j]) j++; if (j === sig.length) return i; }
  return -1;
}
const S = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

// Cada firma: bytes, validación opcional y cálculo opcional de tamaño.
const SIGS = [
  { name: 'PNG', ext: 'png', sig: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], end: (b, o) => { const i = indexOf(b, S('IEND'), o); return i < 0 ? null : i + 8; } },
  { name: 'JPEG', ext: 'jpg', sig: [0xff, 0xd8, 0xff], valid: (b, o) => b[o + 3] >= 0xc0, end: jpegEnd },
  { name: 'GIF', ext: 'gif', sig: S('GIF8'), valid: (b, o) => (b[o + 4] === 0x37 || b[o + 4] === 0x39) && b[o + 5] === 0x61, end: gifEnd },
  { name: 'BMP', ext: 'bmp', sig: S('BM'), valid: (b, o) => { const sz = u32le(b, o + 2); const off = u32le(b, o + 10); return sz > 26 && sz <= b.length - o + 16 && off < sz && u32le(b, o + 6) === 0 && [12, 40, 52, 56, 108, 124].includes(u32le(b, o + 14)); }, end: (b, o) => o + u32le(b, o + 2) },
  { name: 'ZIP (entrada local)', ext: 'zip', sig: [0x50, 0x4b, 0x03, 0x04], valid: (b, o) => b[o + 5] < 0x40 && u16le(b, o + 26) < 1024, end: zipEnd, desc: zipDesc },
  { name: 'ZIP (fin de directorio central)', ext: 'zipend', sig: [0x50, 0x4b, 0x05, 0x06], info: true, desc: (b, o) => { const cl = u16le(b, o + 20); return `${u16le(b, o + 10)} entradas${cl ? `, comentario: "${latin1(b.subarray(o + 22, o + 22 + Math.min(cl, 200)))}"` : ''}`; } },
  { name: 'RAR', ext: 'rar', sig: [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07] },
  { name: '7-Zip', ext: '7z', sig: [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], end: (b, o) => o + 32 + Number(new DataView(b.buffer, b.byteOffset + o + 12, 8).getBigUint64(0, true)) + Number(new DataView(b.buffer, b.byteOffset + o + 20, 8).getBigUint64(0, true)) },
  { name: 'GZIP', ext: 'gz', sig: [0x1f, 0x8b, 0x08], valid: (b, o) => (b[o + 3] & 0xe0) === 0 },
  { name: 'BZIP2', ext: 'bz2', sig: S('BZh'), valid: (b, o) => b[o + 3] >= 0x31 && b[o + 3] <= 0x39 && b[o + 4] === 0x31 && b[o + 5] === 0x41 },
  { name: 'XZ', ext: 'xz', sig: [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00] },
  { name: 'PDF', ext: 'pdf', sig: S('%PDF-'), end: (b, o) => { const i = lastIndexOf(b, S('%%EOF')); return i > o ? i + 5 + (b[i + 5] === 13 ? 1 : 0) + (b[i + 5 + (b[i + 5] === 13 ? 1 : 0)] === 10 ? 1 : 0) : null; } },
  { name: 'ELF', ext: 'elf', sig: [0x7f, 0x45, 0x4c, 0x46], valid: (b, o) => b[o + 4] === 1 || b[o + 4] === 2, desc: (b, o) => `${b[o + 4] === 2 ? '64' : '32'}-bit ${b[o + 5] === 1 ? 'LE' : 'BE'}` },
  { name: 'PE (Windows)', ext: 'exe', sig: S('MZ'), valid: (b, o) => { const p = o + u32le(b, o + 0x3c); return p + 4 < b.length && b[p] === 0x50 && b[p + 1] === 0x45 && b[p + 2] === 0 && b[p + 3] === 0; } },
  { name: 'SQLite', ext: 'sqlite', sig: S('SQLite format 3\0') },
  { name: 'OLE (Office antiguo)', ext: 'ole', sig: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] },
  { name: 'RIFF (WAV/AVI/WEBP)', ext: 'riff', sig: S('RIFF'), valid: (b, o) => /^(WAVE|AVI |WEBP)$/.test(latin1(b.subarray(o + 8, o + 12))), end: (b, o) => o + 8 + u32le(b, o + 4), desc: (b, o) => latin1(b.subarray(o + 8, o + 12)) },
  { name: 'OGG', ext: 'ogg', sig: S('OggS'), valid: (b, o) => b[o + 4] === 0 && (b[o + 5] & 2) === 2 },
  { name: 'FLAC', ext: 'flac', sig: S('fLaC') },
  { name: 'MP3 (ID3)', ext: 'mp3', sig: S('ID3'), valid: (b, o) => b[o + 3] < 5 },
  { name: 'MP4/MOV', ext: 'mp4', sig: S('ftyp'), back: 4, valid: (b, o) => o >= 4 && u32be(b, o - 4) >= 8 && u32be(b, o - 4) < 256 },
  { name: 'TAR', ext: 'tar', sig: S('ustar'), back: 257 },
  { name: 'PEM', ext: 'pem', sig: S('-----BEGIN '), desc: (b, o) => latin1(b.subarray(o + 11, o + 50)).split('-----')[0] },
  { name: 'Java class', ext: 'class', sig: [0xca, 0xfe, 0xba, 0xbe] },
  { name: 'SquashFS', ext: 'sqfs', sig: S('hsqs') },
  { name: 'U-Boot uImage', ext: 'uimg', sig: [0x27, 0x05, 0x19, 0x56] },
  { name: 'Matroska/WebM', ext: 'mkv', sig: [0x1a, 0x45, 0xdf, 0xa3] },
  { name: 'PCAP', ext: 'pcap', sig: [0xd4, 0xc3, 0xb2, 0xa1] },
  { name: 'PCAPNG', ext: 'pcapng', sig: [0x0a, 0x0d, 0x0d, 0x0a], valid: (b, o) => u32le(b, o + 8) === 0x1a2b3c4d },
  { name: 'Script/shebang', ext: 'sh', sig: S('#!/'), valid: (b, o) => o === 0 || b[o - 1] === 10 },
];
const ZLIB = { name: 'Stream zlib', ext: 'zlib', sig: [0x78], valid: (b, o) => [0x01, 0x5e, 0x9c, 0xda].includes(b[o + 1]) };

export function scan(bytes, { zlib = false } = {}) {
  const sigs = SIGS.concat(zlib ? [ZLIB] : []);
  const byFirst = new Array(256).fill(null);
  for (const s of sigs) { const k = s.sig[0]; (byFirst[k] ||= []).push(s); }
  const found = [];
  for (let i = 0; i < bytes.length; i++) {
    const cands = byFirst[bytes[i]];
    if (!cands) continue;
    for (const s of cands) {
      let j = 1; const n = s.sig.length;
      if (i + n > bytes.length) continue;
      while (j < n && bytes[i + j] === s.sig[j]) j++;
      if (j < n) continue;
      try { if (s.valid && !s.valid(bytes, i)) continue; } catch { continue; }
      const off = i - (s.back || 0);
      if (off < 0) continue;
      let end = null, desc = '';
      try { end = s.end ? s.end(bytes, off) : null; } catch {}
      if (end != null && (end <= off || end > bytes.length)) end = Math.min(Math.max(end, off), bytes.length) || null;
      try { desc = s.desc ? s.desc(bytes, off) : ''; } catch {}
      found.push({ off, name: s.name, ext: s.ext, end, desc, info: !!s.info });
      if (s === ZLIB) i += 1;
    }
  }
  // ZIP: agrupar entradas locales consecutivas en un solo resultado.
  const out = [];
  for (const f of found) {
    const prev = out[out.length - 1];
    if (f.ext === 'zip' && prev && prev.ext === 'zip' && prev.end && f.off < prev.end) { prev.entries = (prev.entries || 1) + 1; continue; }
    out.push(f);
  }
  // Fin estimado: si no se conoce, hasta la siguiente firma (no informativa) o fin de archivo.
  const real = out.filter((f) => !f.info);
  real.forEach((f, idx) => {
    f.endGuess = !f.end;
    if (!f.end) f.end = real.slice(idx + 1).find((g) => g.off > f.off)?.off ?? bytes.length;
  });
  return out;
}

// Datos sobrantes después del fin del archivo "principal".
export function trailing(bytes, results) {
  const first = results.find((r) => r.off === 0 && !r.info && !r.endGuess);
  if (!first || first.end >= bytes.length) return null;
  const extra = bytes.length - first.end;
  return { off: first.end, size: extra, type: first.name };
}

function jpegEnd(b, o) {
  let i = o + 2;
  while (i < b.length - 1) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    if (m === 0xd9) return i + 2;
    const len = (b[i + 2] << 8) | b[i + 3];
    if (m === 0xda) {
      i += 2 + len;
      while (i < b.length - 1) {
        if (b[i] === 0xff && b[i + 1] !== 0 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7) && b[i + 1] !== 0xff) break;
        i++;
      }
      continue;
    }
    i += 2 + len;
  }
  return null;
}
function gifEnd(b, o) {
  let i = o + 13;
  const flags = b[o + 10];
  if (flags & 0x80) i += 3 * (1 << ((flags & 7) + 1));
  const skipBlocks = () => { while (i < b.length && b[i] !== 0) i += b[i] + 1; i++; };
  while (i < b.length) {
    const t = b[i];
    if (t === 0x3b) return i + 1;
    if (t === 0x21) { i += 2; skipBlocks(); continue; }
    if (t === 0x2c) {
      const f = b[i + 9]; i += 10;
      if (f & 0x80) i += 3 * (1 << ((f & 7) + 1));
      i++; skipBlocks(); continue;
    }
    return null;
  }
  return null;
}
function zipEnd(b, o) {
  const i = indexOf(b, [0x50, 0x4b, 0x05, 0x06], o);
  return i < 0 ? null : i + 22 + u16le(b, i + 20);
}
function zipDesc(b, o) {
  const nl = u16le(b, o + 26);
  const name = latin1(b.subarray(o + 30, o + 30 + Math.min(nl, 120)));
  return `primer archivo: ${name}${b[o + 6] & 1 ? ' (cifrado)' : ''}`;
}

// ---- ZIP: listar y extraer
export function zipList(b, base = 0) {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(base, b.length - 65557); i--) if (u32le(b, i) === 0x06054b50) { eocd = i; break; }
  const entries = [];
  let comment = '';
  if (eocd >= 0) {
    const n = u16le(b, eocd + 10); let p = u32le(b, eocd + 16);
    comment = latin1(b.subarray(eocd + 22, eocd + 22 + u16le(b, eocd + 20)));
    // Si el ZIP está embebido, el offset del directorio central es relativo al inicio del ZIP.
    if (u32le(b, p) !== 0x02014b50) { const cd = indexOf(b, [0x50, 0x4b, 0x01, 0x02], base); if (cd < 0) return { entries, comment }; base = cd - p; p = cd; } else base = 0;
    for (let k = 0; k < n && u32le(b, p) === 0x02014b50; k++) {
      const flags = u16le(b, p + 8), method = u16le(b, p + 10), csize = u32le(b, p + 20), usize = u32le(b, p + 24);
      const nl = u16le(b, p + 28), el = u16le(b, p + 30), cl = u16le(b, p + 32), loff = u32le(b, p + 42);
      const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl));
      const ec = latin1(b.subarray(p + 46 + nl + el, p + 46 + nl + el + cl));
      entries.push({ name, method, csize, usize, encrypted: !!(flags & 1), local: base + loff, comment: ec, crc: u32le(b, p + 16).toString(16).padStart(8, '0') });
      p += 46 + nl + el + cl;
    }
  } else {
    // Sin directorio central: recorrer entradas locales.
    let p = indexOf(b, [0x50, 0x4b, 0x03, 0x04], base);
    while (p >= 0 && p < b.length - 30 && u32le(b, p) === 0x04034b50) {
      const flags = u16le(b, p + 6), method = u16le(b, p + 8), csize = u32le(b, p + 18), usize = u32le(b, p + 22), nl = u16le(b, p + 26), el = u16le(b, p + 28);
      entries.push({ name: new TextDecoder().decode(b.subarray(p + 30, p + 30 + nl)), method, csize, usize, encrypted: !!(flags & 1), local: p, comment: '', crc: '' });
      if (flags & 8 && !csize) break;
      p = p + 30 + nl + el + csize;
    }
  }
  return { entries, comment };
}
export async function zipExtract(b, e) {
  const p = e.local;
  const nl = u16le(b, p + 26), el = u16le(b, p + 28);
  const start = p + 30 + nl + el;
  const data = b.subarray(start, start + e.csize);
  if (e.encrypted) throw new Error('Entrada cifrada (ZipCrypto/AES) — necesitas la contraseña');
  if (e.method === 0) return data.slice();
  if (e.method === 8) return inflate(data, 'deflate-raw');
  throw new Error('Método de compresión no soportado: ' + e.method);
}
