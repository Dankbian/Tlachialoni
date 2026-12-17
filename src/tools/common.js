// Utilidades compartidas por las herramientas.
export const hex2 = (b) => b.toString(16).padStart(2, '0');
export const toHex = (bytes, sep = '') => Array.from(bytes, hex2).join(sep);
export const fmtSize = (n) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`;
export const hexOff = (n) => '0x' + n.toString(16).toUpperCase().padStart(6, '0');

export function bytesFromHex(s) {
  const clean = s.replace(/0x/gi, '').replace(/[^0-9a-f]/gi, '');
  const out = new Uint8Array(clean.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}
export const latin1 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return s; };
export const utf8dec = (bytes) => new TextDecoder('utf-8', { fatal: false }).decode(bytes);
export const utf8enc = (s) => new TextEncoder().encode(s);
export const isPrint = (b) => (b >= 0x20 && b < 0x7f) || b === 9 || b === 10 || b === 13;
export function printableRatio(bytes, n = bytes.length) {
  n = Math.min(n, bytes.length); if (!n) return 0;
  let p = 0; for (let i = 0; i < n; i++) if (isPrint(bytes[i])) p++;
  return p / n;
}
export function longestPrintRun(bytes) {
  let best = 0, cur = 0;
  for (const b of bytes) { if (isPrint(b)) { cur++; if (cur > best) best = cur; } else cur = 0; }
  return best;
}
export function entropy(bytes) {
  if (!bytes.length) return 0;
  const c = new Uint32Array(256); for (const b of bytes) c[b]++;
  let e = 0; for (const v of c) if (v) { const p = v / bytes.length; e -= p * Math.log2(p); }
  return e;
}

export function download(data, name, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export const DEFAULT_FLAG_RE = '[A-Za-z0-9_\\-]{2,20}\\{[^\\s{}]{2,200}\\}';
export function flagRegex(src) {
  try { return new RegExp(src || DEFAULT_FLAG_RE, 'g'); } catch { return new RegExp(DEFAULT_FLAG_RE, 'g'); }
}
export function findFlags(text, src) {
  const re = flagRegex(src); const out = new Set(); let m;
  while ((m = re.exec(text))) { out.add(m[0]); if (m[0] === '') re.lastIndex++; }
  return [...out];
}

// ---- inflado (zlib / deflate crudo / gzip)
export async function inflate(bytes, format = 'deflate') {
  const ds = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
  return new Uint8Array(await new Response(ds).arrayBuffer());
}
export async function tryInflateAny(bytes) {
  for (const f of ['deflate', 'deflate-raw', 'gzip']) { try { return { format: f, data: await inflate(bytes, f) }; } catch {} }
  return null;
}

// ---- CRC32
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(bytes) { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC_T[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

// ---- MD5 (WebCrypto no lo trae)
export function md5(bytes) {
  const K = new Int32Array(64), S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
  const len = bytes.length, nBlk = ((len + 8) >> 6) + 1;
  const w = new Int32Array(nBlk * 16);
  for (let i = 0; i < len; i++) w[i >> 2] |= bytes[i] << ((i % 4) * 8);
  w[len >> 2] |= 0x80 << ((len % 4) * 8);
  w[nBlk * 16 - 2] = (len * 8) | 0; w[nBlk * 16 - 1] = Math.floor(len / 536870912);
  let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
  for (let blk = 0; blk < nBlk * 16; blk += 16) {
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + w[blk + g]) | 0;
      A = D; D = C; C = B;
      const s = S[(i >> 4) * 4 + (i % 4)];
      B = (B + ((F << s) | (F >>> (32 - s)))) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  const out = new Uint8Array(16), dv = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, i) => dv.setInt32(i * 4, v, true));
  return toHex(out);
}
export async function shaHex(alg, bytes) { return toHex(new Uint8Array(await crypto.subtle.digest(alg, bytes))); }

// ---- Detección de tipo por "magic bytes"
const M = (off, hex, name, ext) => ({ off, sig: bytesFromHex(hex), name, ext });
export const MAGICS = [
  M(0, '89504E470D0A1A0A', 'Imagen PNG', 'png'), M(0, 'FFD8FF', 'Imagen JPEG', 'jpg'),
  M(0, '474946383761', 'Imagen GIF87a', 'gif'), M(0, '474946383961', 'Imagen GIF89a', 'gif'),
  M(0, '424D', 'Imagen BMP', 'bmp'), M(0, '49492A00', 'Imagen TIFF (LE)', 'tif'), M(0, '4D4D002A', 'Imagen TIFF (BE)', 'tif'),
  M(0, '504B0304', 'Archivo ZIP (o docx/xlsx/apk/jar)', 'zip'), M(0, '504B0506', 'ZIP vacío', 'zip'),
  M(0, '526172211A07', 'Archivo RAR', 'rar'), M(0, '377ABCAF271C', 'Archivo 7-Zip', '7z'),
  M(0, '1F8B08', 'GZIP', 'gz'), M(0, '425A68', 'BZIP2', 'bz2'), M(0, 'FD377A585A00', 'XZ', 'xz'),
  M(0, '25504446', 'Documento PDF', 'pdf'), M(0, '7F454C46', 'Ejecutable ELF', 'elf'), M(0, '4D5A', 'Ejecutable Windows (MZ/PE)', 'exe'),
  M(0, 'CAFEBABE', 'Java class / Mach-O fat', 'class'), M(0, 'CFFAEDFE', 'Mach-O 64', 'macho'),
  M(0, '53514C69746520666F726D6174203300', 'Base de datos SQLite', 'sqlite'),
  M(0, 'D0CF11E0A1B11AE1', 'Documento OLE (doc/xls/msg)', 'ole'),
  M(0, '4F676753', 'Audio/Video OGG', 'ogg'), M(0, '664C6143', 'Audio FLAC', 'flac'), M(0, '494433', 'Audio MP3 (ID3)', 'mp3'),
  M(0, '52494646', 'Contenedor RIFF (WAV/AVI/WEBP)', 'riff'), M(4, '66747970', 'Video MP4/MOV (ftyp)', 'mp4'),
  M(0, '1A45DFA3', 'Matroska/WebM', 'mkv'), M(257, '7573746172', 'Archivo TAR', 'tar'),
  M(0, '0061736D', 'WebAssembly', 'wasm'), M(0, 'D4C3B2A1', 'Captura PCAP', 'pcap'), M(0, 'A1B2C3D4', 'Captura PCAP (BE)', 'pcap'),
  M(0, '0A0D0D0A', 'Captura PCAPNG', 'pcapng'), M(0, '2D2D2D2D2D424547494E', 'PEM (clave/certificado)', 'pem'),
  M(0, '00000100', 'Icono ICO', 'ico'), M(0, '774F4646', 'Fuente WOFF', 'woff'), M(0, '7B5C727466', 'Documento RTF', 'rtf'),
  M(0, '213C617263683E', 'Archivo ar / .deb', 'ar'), M(0, '68737173', 'SquashFS', 'sqfs'), M(0, '27051956', 'U-Boot uImage', 'uimg'),
];
export function detectType(bytes) {
  for (const m of MAGICS) {
    if (bytes.length < m.off + m.sig.length) continue;
    let ok = true; for (let i = 0; i < m.sig.length; i++) if (bytes[m.off + i] !== m.sig[i]) { ok = false; break; }
    if (ok) {
      if (m.ext === 'riff' && bytes.length > 12) {
        const sub = latin1(bytes.subarray(8, 12));
        return { ...m, name: { WAVE: 'Audio WAV', AVI: 'Video AVI', WEBP: 'Imagen WEBP' }[sub.trim()] || m.name, ext: { WAVE: 'wav', 'AVI ': 'avi', WEBP: 'webp' }[sub] || 'riff' };
      }
      return m;
    }
  }
  if (printableRatio(bytes, 4096) > 0.95) return { name: 'Texto', ext: 'txt' };
  return { name: 'Desconocido / datos', ext: 'bin' };
}
