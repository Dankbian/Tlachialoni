// Decodificación EXACTA de píxeles (PNG/BMP propios, sin gestión de color ni alfa premultiplicado),
// visor de planos de bits y extractor LSB tipo zsteg.
import { inflate, latin1, isPrint, printableRatio, longestPrintRun, detectType, findFlags } from './common.js';
import { pngChunks } from './meta.js';

const u32le = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const i32le = (b, o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);

// Resultado: { w, h, rgba: Uint8Array, lo?: Uint8Array (bytes bajos en 16-bit), idx?: Uint8Array (paleta), hasAlpha, exact, note }
export async function decodeImage(bytes, mime) {
  const t = detectType(bytes).ext;
  if (t === 'png') { try { return await decodePNG(bytes); } catch (e) { console.warn('PNG propio falló, usando canvas', e); } }
  if (t === 'bmp') { try { return decodeBMP(bytes); } catch (e) { console.warn(e); } }
  const bmp = await createImageBitmap(new Blob([bytes], { type: mime || 'image/' + t }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d', { colorSpace: 'srgb' });
  ctx.drawImage(bmp, 0, 0);
  const d = ctx.getImageData(0, 0, bmp.width, bmp.height);
  return { w: bmp.width, h: bmp.height, rgba: new Uint8Array(d.data.buffer), hasAlpha: true, exact: false, note: t === 'jpg' ? 'JPEG es con pérdida: el LSB de píxeles casi nunca sirve aquí (prueba steghide/outguess fuera del navegador).' : 'Decodificado por el navegador (los valores pueden no ser exactos).' };
}

async function decodePNG(b) {
  const { chunks } = pngChunks(b);
  const ihdr = chunks.find((c) => c.type === 'IHDR').data;
  const dv = new DataView(ihdr.buffer, ihdr.byteOffset, 13);
  const w = dv.getUint32(0), h = dv.getUint32(4), depth = ihdr[8], ctype = ihdr[9], interlace = ihdr[12];
  if (interlace) throw new Error('Adam7 no soportado');
  const idatLen = chunks.filter((c) => c.type === 'IDAT').reduce((a, c) => a + c.len, 0);
  const z = new Uint8Array(idatLen); let o = 0;
  for (const c of chunks) if (c.type === 'IDAT') { z.set(c.data, o); o += c.len; }
  const raw = await inflate(z, 'deflate');
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype];
  const bpp = Math.max(1, (ch * depth) >> 3);
  const stride = (w * ch * depth + 7) >> 3;
  const px = new Uint8Array(stride * h);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = px.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0, up = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      cur[x] = v;
    }
    prev = cur;
  }
  const rgba = new Uint8Array(w * h * 4);
  const lo = depth === 16 ? new Uint8Array(w * h * 4) : null;
  let idx = null;
  const plte = chunks.find((c) => c.type === 'PLTE')?.data;
  const trns = chunks.find((c) => c.type === 'tRNS')?.data;
  const sample = (y, i) => {
    if (depth === 8) return px[y * stride + i];
    if (depth === 16) return px[y * stride + i * 2];
    const bitPos = i * depth; const byte = px[y * stride + (bitPos >> 3)];
    return (byte >> (8 - depth - (bitPos & 7))) & ((1 << depth) - 1);
  };
  const sampleLo = (y, i) => px[y * stride + i * 2 + 1];
  const scale = depth < 8 && ctype !== 3 ? 255 / ((1 << depth) - 1) : 1;
  if (ctype === 3) idx = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4, s0 = x * ch;
    if (ctype === 3) {
      const k = sample(y, x); idx[y * w + x] = k;
      rgba[p] = plte[k * 3]; rgba[p + 1] = plte[k * 3 + 1]; rgba[p + 2] = plte[k * 3 + 2]; rgba[p + 3] = trns && k < trns.length ? trns[k] : 255;
    } else if (ctype === 0 || ctype === 4) {
      const g = Math.round(sample(y, s0) * scale);
      rgba[p] = rgba[p + 1] = rgba[p + 2] = g; rgba[p + 3] = ctype === 4 ? sample(y, s0 + 1) : 255;
      if (lo) { lo[p] = lo[p + 1] = lo[p + 2] = sampleLo(y, s0); lo[p + 3] = ctype === 4 ? sampleLo(y, s0 + 1) : 255; }
    } else {
      for (let c = 0; c < ch; c++) { rgba[p + c] = sample(y, s0 + c); if (lo) lo[p + c] = sampleLo(y, s0 + c); }
      if (ch === 3) { rgba[p + 3] = 255; if (lo) lo[p + 3] = 255; }
    }
  }
  return { w, h, rgba, lo, idx, hasAlpha: ctype === 4 || ctype === 6 || !!trns, exact: true, note: `PNG ${depth}-bit, tipo ${ctype}${idx ? ' (paleta)' : ''}${lo ? ' — 16 bits: el LSB real está en el byte bajo' : ''}` };
}

function decodeBMP(b) {
  const off = u32le(b, 10), hs = u32le(b, 14), w = i32le(b, 18); let h = i32le(b, 22);
  const bpp = b[28] | (b[29] << 8), comp = u32le(b, 30);
  if (![24, 32, 8].includes(bpp) || (comp !== 0 && comp !== 3)) throw new Error('BMP no soportado');
  const top = h < 0; h = Math.abs(h);
  const stride = ((w * bpp + 31) >> 5) << 2;
  const rgba = new Uint8Array(w * h * 4);
  const pal = 14 + hs; let idx = bpp === 8 ? new Uint8Array(w * h) : null;
  for (let y = 0; y < h; y++) {
    const row = off + (top ? y : h - 1 - y) * stride;
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      if (bpp === 8) { const k = b[row + x]; idx[y * w + x] = k; rgba[p] = b[pal + k * 4 + 2]; rgba[p + 1] = b[pal + k * 4 + 1]; rgba[p + 2] = b[pal + k * 4]; rgba[p + 3] = 255; }
      else { const q = row + x * (bpp >> 3); rgba[p] = b[q + 2]; rgba[p + 1] = b[q + 1]; rgba[p + 2] = b[q]; rgba[p + 3] = bpp === 32 ? b[q + 3] : 255; }
    }
  }
  return { w, h, rgba, idx, hasAlpha: bpp === 32, exact: true, note: `BMP ${bpp}-bit` };
}

// ---- Vistas (tipo stegsolve)
const CH = { r: 0, g: 1, b: 2, a: 3 };
export function renderView(img, view, out) {
  const { w, h } = img; const src = view.lo && img.lo ? img.lo : img.rgba; const d = out.data;
  const randMap = view.mode === 'random' ? (() => { const m = new Uint8Array(256 * 3); for (let i = 0; i < m.length; i++) m[i] = (Math.random() * 256) | 0; return m; })() : null;
  for (let i = 0, n = w * h; i < n; i++) {
    const p = i * 4;
    if (view.mode === 'normal') { d[p] = img.rgba[p]; d[p + 1] = img.rgba[p + 1]; d[p + 2] = img.rgba[p + 2]; d[p + 3] = 255; continue; }
    if (view.mode === 'bit') {
      if (view.ch === 'rgb') { for (let c = 0; c < 3; c++) d[p + c] = (src[p + c] >> view.bit) & 1 ? 255 : 0; }
      else { const v = view.ch === 'idx' ? img.idx[i] : src[p + CH[view.ch]]; d[p] = d[p + 1] = d[p + 2] = (v >> view.bit) & 1 ? 255 : 0; }
    } else if (view.mode === 'channel') {
      const v = view.ch === 'idx' ? img.idx[i] : src[p + CH[view.ch] ?? 0]; d[p] = d[p + 1] = d[p + 2] = v;
    } else if (view.mode === 'invert') { d[p] = 255 - img.rgba[p]; d[p + 1] = 255 - img.rgba[p + 1]; d[p + 2] = 255 - img.rgba[p + 2]; }
    else if (view.mode === 'xorlsb') { const v = (src[p] ^ src[p + 1] ^ src[p + 2]) & 1 ? 255 : 0; d[p] = d[p + 1] = d[p + 2] = v; }
    else if (view.mode === 'random') { for (let c = 0; c < 3; c++) d[p + c] = randMap[c * 256 + img.rgba[p + c]]; }
    else if (view.mode === 'gray') { const g = (img.rgba[p] * 0.299 + img.rgba[p + 1] * 0.587 + img.rgba[p + 2] * 0.114) | 0; d[p] = d[p + 1] = d[p + 2] = g; }
    d[p + 3] = 255;
  }
}

// ---- Extractor LSB
// opts: { bits: [7..0 seleccionados], channels: 'rgb' | 'bgr' | 'idx' ..., order: 'xy'|'yx', pack: 'msb'|'lsb', bitHiFirst: bool, lo, limit }
export function extractBits(img, opts) {
  const { w, h } = img; const src = opts.lo && img.lo ? img.lo : img.rgba;
  const bits = [...opts.bits].sort((a, b) => (opts.bitHiFirst !== false ? b - a : a - b));
  const chans = opts.channels === 'idx' ? ['idx'] : opts.channels.split('');
  const limit = opts.limit || Infinity;
  const totalBits = w * h * chans.length * bits.length;
  const out = new Uint8Array(Math.min(Math.floor(totalBits / 8), limit));
  let acc = 0, nb = 0, o = 0;
  const outer = opts.order === 'yx' ? w : h, inner = opts.order === 'yx' ? h : w;
  for (let a = 0; a < outer && o < out.length; a++) for (let b2 = 0; b2 < inner && o < out.length; b2++) {
    const i = opts.order === 'yx' ? b2 * w + a : a * w + b2;
    for (const c of chans) {
      const v = c === 'idx' ? img.idx[i] : src[i * 4 + CH[c]];
      for (const bit of bits) {
        const x = (v >> bit) & 1;
        if (opts.pack === 'lsb') acc |= x << nb; else acc = (acc << 1) | x;
        if (++nb === 8) { out[o++] = acc & 0xff; acc = 0; nb = 0; if (o >= out.length) break; }
      }
    }
  }
  return out;
}

function score(data, flagRe) {
  const text = latin1(data);
  const flags = findFlags(text, flagRe);
  const type = detectType(data);
  const magic = !['Texto', 'Desconocido / datos'].includes(type.name) && type.ext !== 'exe' && type.ext !== 'bmp' ? type.name : null;
  const run = longestPrintRun(data.subarray(0, 256));
  const startRun = (() => { let i = 0; while (i < data.length && isPrint(data[i])) i++; return i; })();
  const pr = printableRatio(data, 128);
  const s = flags.length * 100 + (magic ? 50 : 0) + Math.min(startRun, 64) + (pr > 0.9 ? 20 : 0);
  return { s, flags, magic, startRun, run, pr };
}

// Prueba combinaciones comunes (tipo zsteg) y devuelve las prometedoras.
export function autoScan(img, flagRe) {
  const results = [];
  const bitSets = [[0], [1], [2], [3], [0, 1], [0, 1, 2], [7]];
  let chanSets = ['r', 'g', 'b', 'rgb', 'bgr'];
  if (img.hasAlpha) chanSets = chanSets.concat(['a', 'rgba', 'argb', 'abgr', 'bgra']);
  if (img.idx) chanSets.push('idx');
  for (const lo of img.lo ? [false, true] : [false])
    for (const bits of bitSets) for (const channels of chanSets) for (const order of ['xy', 'yx']) for (const pack of ['msb', 'lsb']) {
      if (order === 'yx' && bits.length > 1) continue;
      const opts = { bits, channels, order, pack, lo, limit: 2048 };
      const data = extractBits(img, opts);
      const sc = score(data, flagRe);
      if (sc.flags.length || sc.magic || sc.startRun >= 8 || (sc.run >= 16 && sc.pr > 0.6)) results.push({ opts, ...sc, preview: latin1(data.subarray(0, 120)).replace(/[^\x20-\x7e]/g, '.') });
    }
  return results.sort((a, b) => b.s - a.s).slice(0, 40);
}
export const describeOpts = (o) => `b${o.bits.join('')},${o.channels},${o.pack},${o.order}${o.lo ? ',lo16' : ''}`;
