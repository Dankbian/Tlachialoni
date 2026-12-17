// Decodificador encadenable (tipo CyberChef reducido) + "magia" + fuerza bruta César/XOR.
import { utf8enc, utf8dec, latin1, bytesFromHex, toHex, printableRatio, findFlags, inflate } from './common.js';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MORSE = { A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.', '.': '.-.-.-', ',': '--..--', '?': '..--..', "'": '.----.', '!': '-.-.--', '/': '-..-.', '(': '-.--.', ')': '-.--.-', '&': '.-...', ':': '---...', ';': '-.-.-.', '=': '-...-', '+': '.-.-.', '-': '-....-', _: '..--.-', '"': '.-..-.', $: '...-..-', '@': '.--.-.', '{': '-.--.', '}': '-.--.-' };
const MORSE_R = Object.fromEntries(Object.entries(MORSE).filter(([k]) => k !== '{' && k !== '}').map(([k, v]) => [v, k]));
const T = (b) => latin1(b);

function b64dec(s) {
  s = T(s).replace(/[\s]/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s)) throw new Error('no es base64');
  while (s.length % 4) s += '=';
  const bin = atob(s); return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function b32dec(b) {
  const s = T(b).toUpperCase().replace(/[\s=]/g, '');
  if (!/^[A-Z2-7]*$/.test(s)) throw new Error('no es base32');
  const out = []; let bits = 0, val = 0;
  for (const c of s) { val = (val << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}
function b32enc(b) { let bits = 0, val = 0, s = ''; for (const x of b) { val = (val << 8) | x; bits += 8; while (bits >= 5) { s += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits) s += B32[(val << (5 - bits)) & 31]; while (s.length % 8) s += '='; return s; }
function b58dec(b) {
  const s = T(b).trim(); let n = 0n;
  for (const c of s) { const i = B58.indexOf(c); if (i < 0) throw new Error('no es base58'); n = n * 58n + BigInt(i); }
  const out = []; while (n > 0n) { out.unshift(Number(n & 255n)); n >>= 8n; }
  for (const c of s) { if (c === '1') out.unshift(0); else break; }
  return new Uint8Array(out);
}
function b58enc(b) { let n = 0n; for (const x of b) n = (n << 8n) | BigInt(x); let s = ''; while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; } for (const x of b) { if (x === 0) s = '1' + s; else break; } return s; }
const rot = (b, n) => b.map((c) => (c >= 65 && c <= 90 ? ((c - 65 + n + 26 * 10) % 26) + 65 : c >= 97 && c <= 122 ? ((c - 97 + n + 26 * 10) % 26) + 97 : c));
const s2b = (s) => utf8enc(s);

// Cada operación: (bytes, arg) => bytes | Promise<bytes>
export const OPS = {
  'Desde Base64': { fn: (b) => b64dec(b) },
  'A Base64': { fn: (b) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return s2b(btoa(s)); } },
  'Desde Base32': { fn: (b) => b32dec(b) },
  'A Base32': { fn: (b) => s2b(b32enc(b)) },
  'Desde Base58': { fn: (b) => b58dec(b) },
  'A Base58': { fn: (b) => s2b(b58enc(b)) },
  'Desde Hex': { fn: (b) => { const s = T(b).replace(/0x|\\x|[\s:,]/gi, ''); if (!/^[0-9a-f]*$/i.test(s) || s.length % 2) throw new Error('no es hex'); return bytesFromHex(s); } },
  'A Hex': { fn: (b) => s2b(toHex(b, ' ')) },
  'Desde Binario': { fn: (b) => { const s = T(b).replace(/[^01]/g, ''); if (!s.length) throw new Error('no es binario'); const o = new Uint8Array(s.length >> 3); for (let i = 0; i < o.length; i++) o[i] = parseInt(s.substr(i * 8, 8), 2); return o; } },
  'A Binario': { fn: (b) => s2b(Array.from(b, (x) => x.toString(2).padStart(8, '0')).join(' ')) },
  'Desde Decimal': { fn: (b) => { const p = T(b).trim().split(/[\s,;]+/).map(Number); if (p.some((n) => isNaN(n) || n > 255)) throw new Error('no es decimal'); return Uint8Array.from(p); } },
  'Desde Octal': { fn: (b) => Uint8Array.from(T(b).trim().split(/[\s,]+/).map((x) => parseInt(x, 8))) },
  'URL decode': { fn: (b) => s2b(decodeURIComponent(T(b).replace(/\+/g, ' '))) },
  'URL encode': { fn: (b) => s2b(encodeURIComponent(utf8dec(b))) },
  'Entidades HTML': { fn: (b) => { const t = document.createElement('textarea'); t.innerHTML = utf8dec(b); return s2b(t.value); } },
  'ROT13': { fn: (b) => rot(b, 13) },
  'ROT-N': { arg: '13', fn: (b, a) => rot(b, parseInt(a) || 0) },
  'ROT47': { fn: (b) => b.map((c) => (c >= 33 && c <= 126 ? ((c - 33 + 47) % 94) + 33 : c)) },
  'Atbash': { fn: (b) => b.map((c) => (c >= 65 && c <= 90 ? 155 - c : c >= 97 && c <= 122 ? 219 - c : c)) },
  'Invertir': { fn: (b) => b.slice().reverse() },
  'XOR (clave hex)': { arg: '41', fn: (b, a) => { const k = bytesFromHex(a); if (!k.length) return b; return b.map((x, i) => x ^ k[i % k.length]); } },
  'XOR (clave texto)': { arg: 'key', fn: (b, a) => { const k = s2b(a); if (!k.length) return b; return b.map((x, i) => x ^ k[i % k.length]); } },
  'Vigenère (descifrar)': { arg: 'clave', fn: (b, a) => { const k = a.toLowerCase().replace(/[^a-z]/g, ''); if (!k) return b; let j = 0; return b.map((c) => { const up = c >= 65 && c <= 90, lo = c >= 97 && c <= 122; if (!up && !lo) return c; const base = up ? 65 : 97; const r = ((c - base - (k.charCodeAt(j++ % k.length) - 97) + 26) % 26) + base; return r; }); } },
  'Vigenère (cifrar)': { arg: 'clave', fn: (b, a) => { const k = a.toLowerCase().replace(/[^a-z]/g, ''); if (!k) return b; let j = 0; return b.map((c) => { const up = c >= 65 && c <= 90, lo = c >= 97 && c <= 122; if (!up && !lo) return c; const base = up ? 65 : 97; return ((c - base + (k.charCodeAt(j++ % k.length) - 97)) % 26) + base; }); } },
  'Desde Morse': { fn: (b) => { const s = T(b).trim(); if (!/^[.\-\s/|]+$/.test(s)) throw new Error('no es morse'); return s2b(s.split(/\s*[/|]\s*|\s{3,}/).map((w) => w.trim().split(/\s+/).map((c) => MORSE_R[c] ?? '?').join('')).join(' ')); } },
  'A Morse': { fn: (b) => s2b(utf8dec(b).toUpperCase().split(' ').map((w) => [...w].map((c) => MORSE[c] || '').join(' ')).join(' / ')) },
  'A1Z26 (números→letras)': { fn: (b) => s2b(T(b).trim().split(/[\s,\-]+/).map((n) => (+n >= 1 && +n <= 26 ? String.fromCharCode(96 + +n) : n === '0' ? ' ' : '?')).join('')) },
  'Bacon (AB)': { fn: (b) => { const s = T(b).toUpperCase().replace(/[^AB]/g, ''); let o = ''; for (let i = 0; i + 5 <= s.length; i += 5) { const n = parseInt(s.substr(i, 5).replace(/A/g, '0').replace(/B/g, '1'), 2); o += String.fromCharCode(97 + n); } return s2b(o); } },
  'Mayúsculas': { fn: (b) => s2b(utf8dec(b).toUpperCase()) },
  'Minúsculas': { fn: (b) => s2b(utf8dec(b).toLowerCase()) },
  'Quitar espacios': { fn: (b) => s2b(T(b).replace(/\s+/g, '')) },
  'Zlib inflate': { fn: (b) => inflate(b, 'deflate') },
  'Raw inflate': { fn: (b) => inflate(b, 'deflate-raw') },
  'Gunzip': { fn: (b) => inflate(b, 'gzip') },
  'JWT decode': { fn: (b) => { const parts = T(b).trim().split('.'); const dec = (p) => JSON.stringify(JSON.parse(utf8dec(b64dec(s2b(p)))), null, 2); return s2b(`// header\n${dec(parts[0])}\n// payload\n${dec(parts[1])}\n// firma: ${parts[2] || '(ninguna)'}`); } },
  'Desde UTF-16LE': { fn: (b) => s2b(new TextDecoder('utf-16le').decode(b)) },
  'Desde charcode/unicode (\\u)': { fn: (b) => s2b(T(b).replace(/\\u([0-9a-f]{4})|\\x([0-9a-f]{2})|&#x([0-9a-f]+);|&#(\d+);/gi, (m, u, x, hx, d) => String.fromCodePoint(parseInt(u || x || hx, u || x || hx ? 16 : 10) || +d))) },
};

export async function runChain(input, chain) {
  let cur = input; const steps = [];
  for (const step of chain) {
    const op = OPS[step.op];
    try { cur = await op.fn(cur, step.arg ?? op.arg); steps.push({ ok: true }); }
    catch (e) { steps.push({ ok: false, err: e.message }); break; }
  }
  return { out: cur, steps };
}

// "Magia": búsqueda en anchura de decodificaciones que dan algo legible o una flag.
const MAGIC_OPS = ['Desde Base64', 'Desde Base32', 'Desde Base58', 'Desde Hex', 'Desde Binario', 'Desde Decimal', 'Desde Morse', 'URL decode', 'ROT13', 'ROT47', 'Invertir', 'Zlib inflate', 'Raw inflate', 'Gunzip', 'Atbash', 'Desde charcode/unicode (\\u)'];
export async function magic(input, flagRe, depth = 4) {
  const results = []; const seen = new Set([toHex(input.subarray(0, 200))]);
  let frontier = [{ data: input, path: [] }];
  for (let d = 0; d < depth && frontier.length; d++) {
    const next = [];
    for (const node of frontier) for (const name of MAGIC_OPS) {
      if (node.path[node.path.length - 1] === name && ['ROT13', 'ROT47', 'Invertir', 'Atbash'].includes(name)) continue;
      let out; try { out = await OPS[name].fn(node.data); } catch { continue; }
      if (!out || !out.length || out.length > 5e6) continue;
      const key = toHex(out.subarray(0, 200));
      if (seen.has(key)) continue; seen.add(key);
      const text = latin1(out.subarray(0, 4000));
      const flags = findFlags(text, flagRe);
      const pr = printableRatio(out, 512);
      const path = [...node.path, name];
      if (flags.length || pr > 0.9) results.push({ path, flags, pr, preview: utf8dec(out.subarray(0, 300)) });
      if (!flags.length && (pr > 0.75 || ['Zlib inflate', 'Raw inflate', 'Gunzip'].includes(name))) next.push({ data: out, path });
    }
    frontier = next.slice(0, 60);
  }
  return results.sort((a, b) => b.flags.length - a.flags.length || a.path.length - b.path.length || b.pr - a.pr).slice(0, 30);
}

// Puntuación por frecuencia de letras (inglés/español) para fuerza bruta.
const FREQ = ' etaoinsrhldcumfpgwybvkxjqz';
function englishScore(b) {
  let s = 0;
  for (const c of b) { const ch = String.fromCharCode(c | 0x20); const i = FREQ.indexOf(ch); if (i >= 0) s += 27 - i; else if (c < 32 && c !== 10 && c !== 13 && c !== 9) s -= 30; else if (c > 126) s -= 20; }
  return s / Math.max(1, b.length);
}
export function caesarAll(b) { return Array.from({ length: 26 }, (_, n) => ({ n, text: latin1(rot(b, n)), score: englishScore(rot(b, n)) })); }
export function xorBrute(b, flagRe) {
  const out = [];
  for (let k = 0; k < 256; k++) { const x = b.map((v) => v ^ k); const text = latin1(x); out.push({ k, text, score: englishScore(x) + findFlags(text, flagRe).length * 100 }); }
  return out.sort((a, b2) => b2.score - a.score).slice(0, 12);
}

// Identificador de hashes por formato.
export function identifyHash(h) {
  h = h.trim(); const out = [];
  const hex = /^[0-9a-f]+$/i.test(h);
  if (/^\$2[aby]?\$\d\d\$/.test(h)) out.push('bcrypt');
  if (/^\$1\$/.test(h)) out.push('md5crypt');
  if (/^\$5\$/.test(h)) out.push('sha256crypt');
  if (/^\$6\$/.test(h)) out.push('sha512crypt (Linux /etc/shadow)');
  if (/^\$y\$/.test(h)) out.push('yescrypt');
  if (/^\$argon2/.test(h)) out.push('Argon2');
  if (/^\$apr1\$/.test(h)) out.push('Apache apr1');
  if (/^[a-z0-9+/]{27}=$/i.test(h)) out.push('SHA-1 en base64');
  if (/^[a-z0-9+/]{43}=$/i.test(h)) out.push('SHA-256 en base64');
  if (hex) {
    const map = { 8: ['CRC32', 'Adler32'], 16: ['MySQL323', 'half MD5'], 32: ['MD5', 'NTLM', 'MD4', 'LM'], 40: ['SHA-1', 'RIPEMD-160', 'MySQL5 (sin *)'], 56: ['SHA-224', 'SHA3-224'], 64: ['SHA-256', 'SHA3-256', 'BLAKE2s'], 96: ['SHA-384', 'SHA3-384'], 128: ['SHA-512', 'SHA3-512', 'Whirlpool', 'BLAKE2b'] };
    out.push(...(map[h.length] || []));
  }
  if (/^\*[0-9A-F]{40}$/.test(h)) out.push('MySQL 4.1+');
  if (/^[0-9a-f]{32}:[0-9a-f]{32}$/i.test(h)) out.push('LM:NTLM (pwdump)');
  return out.length ? out : ['Desconocido'];
}
