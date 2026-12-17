import { icon } from '../icons.js';
import { h, toast, copy, fileDrop, pickFile, modal } from '../ui.js';
import { shareFile } from './chat.js';
import * as C from '../tools/common.js';
import { analyze, pngFixDims } from '../tools/meta.js';
import { scan, trailing, zipList, zipExtract } from '../tools/carve.js';
import { decodeImage, renderView, extractBits, autoScan, describeOpts } from '../tools/image.js';
import { decodeAudio, spectrogram, waveform } from '../tools/audio.js';
import { OPS, runChain, magic, caesarAll, xorBrute, identifyHash } from '../tools/decoder.js';

const TABS = [['resumen', 'Resumen'], ['meta', 'Metadatos'], ['binwalk', 'Binwalk / Carving'], ['strings', 'Strings'], ['hex', 'Hex'], ['stego', 'Estego imagen'], ['audio', 'Audio'], ['decoder', 'Decodificador'], ['hash', 'Hashes']];
const NEEDS_FILE = new Set(['resumen', 'meta', 'binwalk', 'strings', 'hex', 'stego', 'audio']);

export function toolsView(app, params) {
  let tab = params.tab || app._toolTab || 'resumen';
  const fileBar = h('div.filebar');
  const tabs = h('div.tabs');
  const body = h('div');
  const el = h('div.page', h('div.pagehead', h('h2', icon('tools'), 'Herramientas'), h('small.mut', 'Todo corre en tu navegador: los archivos no salen de tu equipo (a menos que los compartas).')), fileBar, tabs, body);
  const setFile = (f) => { app.toolFile = f; drawBar(); drawTab(); };
  const loadFile = async (file) => {
    if (!file) return;
    if (file.size > 200 * 1024 * 1024) return toast('Archivo muy grande para el navegador (máx 200 MB)', 'err');
    setFile({ name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });
  };
  fileDrop(fileBar, loadFile);
  const drawBar = () => {
    const f = app.toolFile;
    fileBar.replaceChildren(
      h('span.fileorb', icon('folder')),
      f ? h('div.grow', h('b', f.name), h('small.mut', ` · ${C.fmtSize(f.bytes.length)} · ${C.detectType(f.bytes).name}`)) : h('div.grow.mut', 'Arrastra un archivo aquí o elige uno para analizarlo'),
      h('button', { onclick: async () => loadFile(await pickFile()) }, icon('folder'), f ? 'Cambiar' : 'Elegir archivo'),
      f ? h('button', { title: 'Compartir este archivo en el chat', onclick: () => shareToChat(app, f) }, icon('share'), 'Compartir') : null,
      f ? h('button.icon', { title: 'Cerrar archivo', onclick: () => setFile(null) }, icon('close')) : null);
  };
  const drawTabs = () => tabs.replaceChildren(...TABS.map(([k, l]) => h('button' + (tab === k ? '.act' : ''), { onclick: () => { tab = k; app._toolTab = k; drawTabs(); drawTab(); } }, l)));
  const drawTab = () => {
    const f = app.toolFile;
    if (NEEDS_FILE.has(tab) && !f) { body.replaceChildren(h('div.empty', 'Carga un archivo para usar esta herramienta. ', tab === 'stego' ? '(PNG/BMP se leen bit a bit exactos)' : '')); return; }
    const fn = { resumen: summaryTab, meta: metaTab, binwalk: binwalkTab, strings: stringsTab, hex: hexTab, stego: stegoTab, audio: audioTab, decoder: decoderTab, hash: hashTab }[tab];
    body.replaceChildren(h('div.mut', h('span.spinner'), ' Procesando…'));
    setTimeout(async () => {
      try { body.replaceChildren(await fn(app, f, { go: (t) => { tab = t; drawTabs(); drawTab(); }, setFile })); }
      catch (e) { console.error(e); body.replaceChildren(h('div.err', 'Error: ' + e.message)); }
    }, 10);
  };
  return { el, mount() { drawBar(); drawTabs(); drawTab(); } };
}

async function shareToChat(app, f) {
  const st = app.store.state;
  const chans = [['general', '# general'], ...[...st.ctfs.values()].filter((c) => !c.deleted).map((c) => ['ctf:' + c.id, '# ' + c.name])];
  const sel = h('select', chans.map(([v, l]) => h('option', { value: v }, l)));
  const txt = h('input', { placeholder: 'Mensaje (opcional)' });
  const r = await modal('Compartir archivo', h('div.form', h('label', h('span', 'Canal'), sel), h('label', h('span', 'Mensaje'), txt)), [{ label: 'Cancelar', value: () => null }, { label: 'Compartir', primary: true, value: () => true }]);
  if (r) await shareFile(app, sel.value, new File([f.bytes], f.name, { type: f.type || '' }), txt.value);
}

const kvTable = (rows) => h('table.kv', h('tbody', rows.map(([k, v]) => h('tr', h('td', k), h('td', /^https?:\/\//.test(v) ? h('a', { href: v, target: '_blank', rel: 'noopener noreferrer' }, v) : v)))));
const flagBox = (app, flags) => flags.length ? h('div.warn', h('b', 'Posibles flags encontradas:'), flags.map((f) => h('div.row', h('span.flagtxt.grow', f), h('button.sm', { onclick: () => copy(f, 'Copiada') }, 'Copiar'), h('button.sm', { onclick: () => app.addFlagDialog({ flag: f }) }, 'Registrar')))) : null;

// ---------- Resumen
async function summaryTab(app, f, nav) {
  const b = f.bytes; const t = C.detectType(b);
  const [sha1, sha256] = await Promise.all([C.shaHex('SHA-1', b), C.shaHex('SHA-256', b)]);
  const md5 = b.length < 100e6 ? C.md5(b) : '(archivo muy grande)';
  const ent = C.entropy(b);
  const sigs = scan(b);
  const tr = trailing(b, sigs);
  const text = C.latin1(b.length > 30e6 ? b.subarray(0, 30e6) : b);
  const u16 = new TextDecoder('utf-16le').decode(b.length > 10e6 ? b.subarray(0, 10e6) : b);
  const flags = [...new Set([...app.flagsIn(text), ...app.flagsIn(u16)])];
  const hints = [];
  if (tr) hints.push(['binwalk', `Hay ${tr.size} bytes después del final del ${tr.type} (offset ${C.hexOff(tr.off)}).`]);
  const emb = sigs.filter((s) => s.off > 0 && !s.info);
  if (emb.length) hints.push(['binwalk', `${emb.length} firma(s) de archivo embebido detectadas (${[...new Set(emb.map((s) => s.name))].slice(0, 5).join(', ')}).`]);
  if (ent > 7.5 && !['zip', 'gz', 'jpg', 'png', '7z', 'rar', 'mp3', 'mp4', 'xz', 'bz2', 'ogg', 'flac'].includes(t.ext)) hints.push(['hex', `Entropía muy alta (${ent.toFixed(2)}): probablemente cifrado o comprimido.`]);
  if (['png', 'bmp', 'gif'].includes(t.ext)) hints.push(['stego', 'Imagen sin pérdida: revisa los planos de bits y el escaneo LSB automático.']);
  if (t.ext === 'jpg') hints.push(['meta', 'JPEG: revisa EXIF/comentarios. Para steghide/outguess necesitas herramientas fuera del navegador (stegseek).']);
  if (['wav', 'mp3', 'ogg', 'flac'].includes(t.ext)) hints.push(['audio', 'Audio: mira el espectrograma (texto/imagen escondida) y el LSB de muestras.']);
  if (t.ext === 'zip') hints.push(['binwalk', 'ZIP: lista/extrae su contenido en Binwalk.']);
  if (t.ext === 'txt') hints.push(['decoder', 'Texto: prueba la "Magia" del decodificador.']);
  return h('div.col',
    flagBox(app, flags),
    h('div.card', kvTable([['Nombre', f.name], ['Tamaño', `${C.fmtSize(b.length)} (${b.length} bytes)`], ['Tipo (magic bytes)', t.name], ['Primeros bytes', C.toHex(b.subarray(0, 16), ' ')], ['Entropía', `${ent.toFixed(3)} bits/byte`], ['MD5', md5], ['SHA-1', sha1], ['SHA-256', sha256]])),
    hints.length ? h('div.card', h('h3', icon('bulb'), 'Pistas'), hints.map(([tab, txt]) => h('div.row', { style: { padding: '4px 0' } }, h('span.grow', txt), h('button.sm', { onclick: () => nav.go(tab) }, 'Abrir', icon('go'))))) : null);
}

// ---------- Metadatos
async function metaTab(app, f) {
  const secs = await analyze(f.bytes, f.name);
  const allText = secs.flatMap((s) => s.rows.map((r) => r.join(' '))).join('\n');
  return h('div.col', flagBox(app, app.flagsIn(allText)),
    h('div.row', h('button.sm', { onclick: () => copy(secs.map((s) => `== ${s.title}\n` + s.rows.map((r) => r.join(': ')).join('\n')).join('\n\n'), 'Metadatos copiados') }, 'Copiar todo como texto')),
    secs.map((s) => h('div.card' + (s.highlight ? '' : ''), { style: s.highlight ? { borderTop: '4px solid var(--gold)' } : null }, h('h3', s.title),
      (s.warn || []).map((w) => h('div.warn', w)),
      s.pngFix ? h('button', { onclick: async (e) => { e.target.disabled = true; e.target.textContent = 'Buscando… (puede tardar)'; await new Promise((r) => setTimeout(r, 20)); const r = pngFixDims(f.bytes); e.target.disabled = false; e.target.textContent = 'Arreglar dimensiones (fuerza bruta CRC)'; if (!r) return toast('No encontré dimensiones que cuadren con el CRC', 'err'); toast(`Dimensiones reales: ${r.width}×${r.height} (antes ${r.orig.join('×')})`, 'ok', 6000); C.download(r.bytes, f.name.replace(/(\.png)?$/i, '_fixed.png'), 'image/png'); } }, 'Arreglar dimensiones (fuerza bruta CRC)') : null,
      kvTable(s.rows))));
}

// ---------- Binwalk
async function binwalkTab(app, f) {
  const b = f.bytes;
  const zl = h('input', { type: 'checkbox' });
  const out = h('div');
  const run = () => {
    const res = scan(b, { zlib: zl.checked });
    const tr = trailing(b, res);
    out.replaceChildren(
      tr ? h('div.warn', `${tr.size} bytes después del fin del ${tr.type} en ${C.hexOff(tr.off)} `, h('button.sm', { onclick: () => C.download(b.slice(tr.off), `${f.name}_extra_${tr.off.toString(16)}.bin`) }, 'Extraer sobrante'), ' ', h('button.sm', { onclick: () => openBytes(b.slice(tr.off), `${f.name}_extra.bin`) }, 'Analizar sobrante')) : null,
      h('table', h('thead', h('tr', h('th', 'Offset'), h('th', 'Tipo'), h('th', 'Tamaño'), h('th', 'Descripción'), h('th', ''))),
        h('tbody', res.map((r) => h('tr',
          h('td.mono', C.hexOff(r.off), h('br'), h('small.mut', r.off)),
          h('td', h('b', r.name), r.entries ? h('small.mut', ` (${r.entries} entradas)`) : null),
          h('td', r.info ? '' : `${C.fmtSize(r.end - r.off)}${r.endGuess ? ' ~' : ''}`),
          h('td', h('small', r.desc)),
          h('td', r.info ? null : h('div.row', h('button.sm', { onclick: () => C.download(b.slice(r.off, r.end), `${r.off.toString(16)}.${r.ext}`) }, 'Extraer'), h('button.sm', { onclick: () => openBytes(b.slice(r.off, r.end), `${f.name}_${r.off.toString(16)}.${r.ext}`) }, 'Analizar'), r.ext === 'zip' ? h('button.sm', { onclick: () => showZip(b, r.off) }, 'Ver ZIP') : null)))))),
      res.length ? null : h('div.empty', 'No se encontraron firmas conocidas.'));
  };
  const openBytes = (bytes, name) => { app.toolFile = { name, bytes, type: '' }; app.go('tools', { tab: 'resumen' }); };
  const zipBox = h('div');
  const showZip = (bytes, off) => {
    const { entries, comment } = zipList(bytes, off);
    zipBox.replaceChildren(h('div.card', h('h3', icon('box'), 'Contenido del ZIP'), comment ? h('div.warn', 'Comentario del ZIP: ', h('code', comment)) : null,
      h('table', h('thead', h('tr', h('th', 'Archivo'), h('th', 'Tamaño'), h('th', 'Método'), h('th', 'CRC'), h('th', ''))),
        h('tbody', entries.map((e) => h('tr', h('td.mono', e.name, e.encrypted ? h('span.lockmark', { title: 'Cifrado' }, icon('lock')) : '', e.comment ? h('div.mut', 'comentario: ' + e.comment) : null), h('td', C.fmtSize(e.usize)), h('td', { 0: 'store', 8: 'deflate', 99: 'AES' }[e.method] || e.method), h('td.mono', e.crc),
          h('td', e.name.endsWith('/') ? null : h('div.row', h('button.sm', { onclick: async () => { try { C.download(await zipExtract(bytes, e), e.name.split('/').pop()); } catch (x) { toast(x.message, 'err', 5000); } } }, 'Extraer'), h('button.sm', { onclick: async () => { try { openBytes(await zipExtract(bytes, e), e.name.split('/').pop()); } catch (x) { toast(x.message, 'err', 5000); } } }, 'Analizar'))))))),
      entries.some((e) => e.encrypted) ? h('div.warn', 'Hay entradas cifradas. Fuera del navegador: ', h('code', 'zip2john archivo.zip > h; john h --wordlist=rockyou.txt'), ' o ', h('code', 'bkcrack'), ' si conoces texto plano.') : null));
  };
  zl.onchange = run;
  run();
  return h('div.col', h('label.row', zl, h('span', 'Incluir streams zlib (muchos falsos positivos)')), out, zipBox,
    C.detectType(b).ext === 'zip' ? h('div', h('button', { onclick: () => showZip(b, 0) }, 'Ver contenido del ZIP')) : null);
}

// ---------- Strings
async function stringsTab(app, f) {
  const minIn = h('input', { type: 'number', value: 6, style: { width: '80px' } });
  const encSel = h('select', { style: { width: '170px' } }, h('option', { value: 'a' }, 'ASCII'), h('option', { value: 'u' }, 'UTF-16LE'), h('option', { value: 'b' }, 'ASCII + UTF-16LE'));
  const filt = h('input', { placeholder: 'Filtrar (texto o /regex/)' });
  const onlyFlags = h('input', { type: 'checkbox' });
  const out = h('div');
  let all = [];
  const extract = () => {
    const b = f.bytes; const min = Math.max(2, +minIn.value || 4); const res = [];
    if (encSel.value !== 'u') { let s = -1; for (let i = 0; i <= b.length; i++) { const p = i < b.length && b[i] >= 0x20 && b[i] < 0x7f; if (p && s < 0) s = i; if (!p && s >= 0) { if (i - s >= min) res.push([s, C.latin1(b.subarray(s, i)), 'a']); s = -1; } } }
    if (encSel.value !== 'a') for (const start of [0, 1]) { let s = -1; for (let i = start; i <= b.length - 1; i += 2) { const p = i < b.length - 1 && b[i] >= 0x20 && b[i] < 0x7f && b[i + 1] === 0; if (p && s < 0) s = i; if (!p && s >= 0) { if ((i - s) / 2 >= min) { let t = ''; for (let k = s; k < i; k += 2) t += String.fromCharCode(b[k]); res.push([s, t, 'u']); } s = -1; } } }
    all = res.sort((x, y) => x[0] - y[0]);
    render();
  };
  const render = () => {
    let list = all; const q = filt.value;
    if (q) { let re; const m = q.match(/^\/(.+)\/([a-z]*)$/); try { re = m ? new RegExp(m[1], m[2]) : null; } catch {} list = list.filter((s) => (re ? re.test(s[1]) : s[1].toLowerCase().includes(q.toLowerCase()))); }
    if (onlyFlags.checked) list = list.filter((s) => app.flagsIn(s[1]).length);
    const flags = [...new Set(all.flatMap((s) => app.flagsIn(s[1])))];
    out.replaceChildren(flagBox(app, flags), h('div.row', h('small.mut', `${list.length} de ${all.length} cadenas${list.length > 5000 ? ' (mostrando 5000)' : ''}`), h('span.grow'), h('button.sm', { onclick: () => C.download(list.map((s) => s[1]).join('\n'), f.name + '.strings.txt', 'text/plain') }, 'Descargar')),
      h('div.out', { style: { maxHeight: '62vh' } }, list.slice(0, 5000).map((s) => h('div', h('span.mut', C.hexOff(s[0]) + (s[2] === 'u' ? ' u16 ' : '     ')), app.flagsIn(s[1]).length ? h('span.hl', s[1]) : s[1]))));
  };
  minIn.onchange = extract; encSel.onchange = extract; filt.oninput = render; onlyFlags.onchange = render;
  extract();
  return h('div.col', h('div.row', h('label.row', 'Longitud mínima', minIn), encSel, h('div.grow', filt), h('label.row', onlyFlags, 'Solo flags')), out);
}

// ---------- Hex
async function hexTab(app, f) {
  const b = f.bytes; const ROW = 16, RH = 20; const rows = Math.ceil(b.length / ROW);
  const view = h('div.hexview'); const inner = h('div', { style: { height: Math.min(rows * RH, 3.3e7) + 'px', position: 'relative' } }); view.append(inner);
  const scale = rows * RH > 3.3e7 ? (rows * RH) / 3.3e7 : 1;
  let hl = null;
  const draw = () => {
    const first = Math.floor((view.scrollTop * scale) / RH); const n = Math.ceil(view.clientHeight / RH) + 2;
    const frag = [];
    for (let r = first; r < Math.min(rows, first + n); r++) {
      const o = r * ROW; const chunk = b.subarray(o, o + ROW);
      const hexParts = [], asc = [];
      for (let i = 0; i < ROW; i++) {
        const x = chunk[i]; const inHl = hl && o + i >= hl[0] && o + i < hl[1];
        const hs = x === undefined ? '  ' : C.hex2(x); const as = x === undefined ? ' ' : x >= 0x20 && x < 0x7f ? String.fromCharCode(x) : '.';
        hexParts.push(inHl ? h('span.hl', hs) : hs, i === 7 ? '  ' : ' '); asc.push(inHl ? h('span.hl', as) : as);
      }
      frag.push(h('div.hexrow', { style: { position: 'absolute', top: (r * RH) / scale + 'px', left: 0, right: 0 } }, h('span.o', o.toString(16).padStart(8, '0')), '  ', ...hexParts, ' ', h('span.a', ...asc)));
    }
    inner.replaceChildren(...frag);
  };
  view.addEventListener('scroll', () => requestAnimationFrame(draw));
  const goTo = (off) => { view.scrollTop = (Math.floor(off / ROW) * RH) / scale - 60; draw(); };
  const gotoIn = h('input', { placeholder: 'Ir a offset (0x1A2B o decimal)', style: { width: '230px' }, onkeydown: (e) => { if (e.key === 'Enter') goTo(Number(gotoIn.value.trim())); } });
  const searchIn = h('input', { placeholder: 'Buscar texto o hex (ej: 50 4B 03 04)', style: { width: '280px' } });
  const mode = h('select', { style: { width: '90px' } }, h('option', { value: 't' }, 'Texto'), h('option', { value: 'x' }, 'Hex'));
  let lastHit = -1;
  const search = () => {
    const pat = mode.value === 'x' ? C.bytesFromHex(searchIn.value) : C.utf8enc(searchIn.value);
    if (!pat.length) return;
    for (let k = 0; k < 2; k++) {
      const start = k ? 0 : lastHit + 1;
      outer: for (let i = start; i <= b.length - pat.length; i++) { for (let j = 0; j < pat.length; j++) if (b[i + j] !== pat[j]) continue outer; lastHit = i; hl = [i, i + pat.length]; goTo(i); info.textContent = `Encontrado en ${C.hexOff(i)} (${i})`; return; }
    }
    info.textContent = 'No encontrado';
  };
  searchIn.onkeydown = (e) => { if (e.key === 'Enter') search(); };
  const info = h('small.mut');
  setTimeout(draw, 0);
  return h('div.col', h('div.row', gotoIn, mode, searchIn, h('button.sm', { onclick: search }, 'Buscar / siguiente'), info), view);
}

// ---------- Estego imagen
async function stegoTab(app, f) {
  const img = await decodeImage(f.bytes, f.type);
  const canvas = h('canvas.pix', { width: img.w, height: img.h });
  const ctx = canvas.getContext('2d'); const id = ctx.createImageData(img.w, img.h);
  const chans = ['r', 'g', 'b', ...(img.hasAlpha ? ['a'] : []), 'rgb', ...(img.idx ? ['idx'] : [])];
  // lista de vistas tipo stegsolve
  const views = [{ mode: 'normal', label: 'Original' }, { mode: 'invert', label: 'Invertido' }, { mode: 'gray', label: 'Escala de grises' }, { mode: 'random', label: 'Mapa de color aleatorio' }, { mode: 'xorlsb', label: 'XOR de LSB (R^G^B)' }];
  for (const c of chans) { if (c !== 'rgb') views.push({ mode: 'channel', ch: c, label: `Canal ${c.toUpperCase()} completo` }); for (let bit = 7; bit >= 0; bit--) views.push({ mode: 'bit', ch: c, bit, label: `${c === 'idx' ? 'Índice paleta' : c.toUpperCase()} — plano ${bit}` }); }
  let vi = 0; const lo = h('input', { type: 'checkbox' });
  const label = h('b', { style: { minWidth: '220px', textAlign: 'center' } });
  const sel = h('select', { style: { width: '240px' }, onchange: () => { vi = +sel.value; draw(); } }, views.map((v, i) => h('option', { value: i }, v.label)));
  const applyZoom = () => { if (zoom.value === 'fit') { canvas.style.width = '100%'; canvas.style.maxWidth = Math.max(img.w, Math.min(img.w * 16, 900)) + 'px'; } else { canvas.style.width = img.w * +zoom.value + 'px'; canvas.style.maxWidth = 'none'; } };
  const zoom = h('select', { style: { width: '90px' }, onchange: () => applyZoom() }, ['fit', 1, 2, 4, 8, 16].map((z) => h('option', { value: z }, z === 'fit' ? 'Ajustar' : z + 'x')));
  applyZoom();
  const draw = () => { renderView(img, { ...views[vi], lo: lo.checked }, id); ctx.putImageData(id, 0, 0); label.textContent = views[vi].label; sel.value = vi; };
  const step = (d) => { vi = (vi + d + views.length) % views.length; draw(); };
  lo.onchange = draw;
  const keyh = (e) => { if (!canvas.isConnected) return document.removeEventListener('keydown', keyh); if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return; if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); };
  document.addEventListener('keydown', keyh);
  draw();

  // Extractor
  const bitBoxes = Array.from({ length: 8 }, (_, i) => h('input', { type: 'checkbox', checked: i === 0 }));
  const chSel = h('select', ['rgb', 'bgr', 'r', 'g', 'b', ...(img.hasAlpha ? ['a', 'rgba', 'argb', 'abgr', 'bgra'] : []), ...(img.idx ? ['idx'] : [])].map((c) => h('option', { value: c }, c)));
  const order = h('select', h('option', { value: 'xy' }, 'Por filas (xy)'), h('option', { value: 'yx' }, 'Por columnas (yx)'));
  const pack = h('select', h('option', { value: 'msb' }, 'Primer bit = MSB del byte'), h('option', { value: 'lsb' }, 'Primer bit = LSB del byte'));
  const hiFirst = h('select', h('option', { value: '1' }, 'Bits del canal: alto→bajo'), h('option', { value: '0' }, 'Bits del canal: bajo→alto'));
  const out = h('div');
  const currentOpts = () => ({ bits: bitBoxes.map((b, i) => (b.checked ? i : -1)).filter((i) => i >= 0), channels: chSel.value, order: order.value, pack: pack.value, bitHiFirst: hiFirst.value === '1', lo: lo.checked });
  const extract = () => {
    const o = currentOpts(); if (!o.bits.length) return toast('Elige al menos un bit', 'err');
    const data = extractBits(img, o); showData(data, describeOpts(o));
  };
  const showData = (data, desc) => {
    const t = C.detectType(data); const text = C.latin1(data.subarray(0, 20000));
    out.replaceChildren(h('div.card.col', h('div.row', h('b', desc), h('small.mut', `${data.length} bytes · inicio parece: ${t.name}`), h('span.grow'),
      h('button.sm', { onclick: () => C.download(data, `lsb_${desc.replace(/,/g, '_')}.${t.ext}`) }, 'Descargar'),
      h('button.sm', { onclick: () => { app.toolFile = { name: `lsb_${desc}.${t.ext}`, bytes: data, type: '' }; app.go('tools', { tab: 'resumen' }); } }, 'Analizar resultado')),
      flagBox(app, app.flagsIn(text)),
      h('div.out', { style: { maxHeight: '180px' } }, text.slice(0, 3000).replace(/[^\x20-\x7e\n]/g, '·')),
      h('div.out', { style: { maxHeight: '140px' } }, C.toHex(data.subarray(0, 512), ' '))));
  };
  const scanOut = h('div');
  const auto = async (e) => {
    e.target.disabled = true; scanOut.replaceChildren(h('span.spinner'), ' Probando combinaciones…'); await new Promise((r) => setTimeout(r, 20));
    const res = autoScan(img, app.flagRe());
    e.target.disabled = false;
    scanOut.replaceChildren(res.length ? h('table', h('thead', h('tr', h('th', 'Combinación'), h('th', 'Resultado'), h('th', ''))), h('tbody', res.map((r) => h('tr',
      h('td.mono', describeOpts(r.opts), r.flags.length ? h('div', h('span.pill.gold', icon('flag'), 'flag')) : r.magic ? h('div', h('span.pill.blue', r.magic)) : null),
      h('td.mono', { style: { fontSize: '12px' } }, r.preview),
      h('td', h('button.sm', { onclick: () => { r.opts.bits.forEach(() => {}); bitBoxes.forEach((b, i) => (b.checked = r.opts.bits.includes(i))); chSel.value = r.opts.channels; order.value = r.opts.order; pack.value = r.opts.pack; lo.checked = !!r.opts.lo; hiFirst.value = '1'; showData(extractBits(img, r.opts), describeOpts(r.opts)); } }, 'Extraer todo')))))) : h('div.mut', 'Nada obvio con las combinaciones comunes. Revisa los planos de bits a ojo (flechas izquierda/derecha) y prueba otras opciones manualmente.'));
  };
  return h('div.col',
    h('div.' + (img.exact ? 'ok' : 'warn'), `${img.w}×${img.h} px · ${img.note}`),
    h('div.row', h('button', { onclick: () => step(-1), title: 'Plano anterior' }, icon('left')), label, h('button', { onclick: () => step(1), title: 'Plano siguiente' }, icon('right')), sel, zoom, img.lo ? h('label.row', lo, 'Usar byte bajo (16-bit)') : null,
      h('button.sm', { onclick: () => canvas.toBlob((bl) => C.download(bl, `${f.name}_${views[vi].label.replace(/\W+/g, '_')}.png`)) }, 'Guardar vista'), h('small.mut', 'Usa las flechas del teclado para recorrer planos')),
    h('div', { style: { overflow: 'auto', maxHeight: '60vh' } }, canvas),
    h('div.card.col', h('h3', icon('search'), 'Extractor LSB (tipo zsteg)'),
      h('div.row', h('button.primary', { onclick: auto }, icon('bolt'), 'Escaneo automático'), h('small.mut', 'Prueba ~200 combinaciones de bits/canales/orden y muestra las que dan texto, flags o archivos.')),
      scanOut,
      h('div.bitgrid', h('span', 'Bits:'), bitBoxes.map((b, i) => h('label', b, ' ' + i))),
      h('div.row', h('div', { style: { width: '110px' } }, chSel), h('div', { style: { width: '170px' } }, order), h('div', { style: { width: '220px' } }, pack), h('div', { style: { width: '210px' } }, hiFirst), h('button', { onclick: extract }, 'Extraer')),
      out));
}

// ---------- Audio
async function audioTab(app, f) {
  const url = URL.createObjectURL(new Blob([f.bytes], { type: f.type || 'audio/wav' }));
  let buf;
  try { buf = await decodeAudio(f.bytes); } catch { return h('div.err', 'El navegador no pudo decodificar este audio (prueba WAV/MP3/OGG/FLAC).'); }
  const spec = h('canvas', { style: { width: '100%', height: '420px', imageRendering: 'auto', border: '1px solid var(--line)', background: '#000' } });
  const wave = h('canvas', { style: { width: '100%', height: '100px', border: '1px solid var(--line)' } });
  const size = h('select', { style: { width: '120px' } }, [512, 1024, 2048, 4096, 8192].map((n) => h('option', { value: n, selected: n === 2048 }, 'FFT ' + n)));
  const chan = h('select', { style: { width: '140px' } }, Array.from({ length: buf.numberOfChannels }, (_, i) => h('option', { value: i }, `Canal ${i + 1}`)), buf.numberOfChannels > 1 ? h('option', { value: 'mix' }, 'Mezcla') : null);
  const maxF = h('input', { type: 'number', placeholder: 'Frec. máx (Hz)', style: { width: '140px' } });
  const log = h('input', { type: 'checkbox' });
  const floor = h('input', { type: 'range', min: -140, max: -30, value: -90, style: { width: '140px' } });
  const info = h('small.mut');
  const draw = () => { const r = spectrogram(buf, spec, { size: +size.value, channel: chan.value, maxFreq: +maxF.value || 0, log: log.checked, floor: +floor.value }); info.textContent = `${buf.sampleRate} Hz (remuestreado por el navegador) · ${buf.numberOfChannels} canal(es) · ${buf.duration.toFixed(2)} s · eje Y hasta ${Math.round(r.fMax)} Hz`; };
  [size, chan, log, floor].forEach((x) => (x.onchange = draw)); maxF.onchange = draw;
  setTimeout(() => { draw(); waveform(buf, wave); }, 0);
  // LSB de muestras PCM (WAV)
  const lsbOut = h('div');
  const isWav = C.detectType(f.bytes).ext === 'wav';
  const lsb = () => {
    const b = f.bytes; let p = 12, fmt = null, data = null;
    while (p + 8 <= b.length) { const id = C.latin1(b.subarray(p, p + 4)); const len = b[p + 4] | (b[p + 5] << 8) | (b[p + 6] << 16) | (b[p + 7] << 24); if (id === 'fmt ') fmt = { bits: b[p + 22] | (b[p + 23] << 8) }; if (id === 'data') { data = b.subarray(p + 8, p + 8 + len); break; } p += 8 + len + (len & 1); }
    if (!fmt || !data) return toast('WAV sin chunk fmt/data', 'err');
    const bps = fmt.bits >> 3; const nb = +lsbBits.value; const outB = new Uint8Array(Math.floor((data.length / bps) * nb / 8)); let acc = 0, n = 0, o = 0;
    for (let i = 0; i < data.length && o < outB.length; i += bps) { const v = data[i]; for (let k = nb - 1; k >= 0; k--) { acc = (acc << 1) | ((v >> k) & 1); if (++n === 8) { outB[o++] = acc; acc = 0; n = 0; } } }
    const text = C.latin1(outB.subarray(0, 20000));
    lsbOut.replaceChildren(flagBox(app, app.flagsIn(text)), h('div.row', h('small.mut', `${outB.length} bytes · ${C.detectType(outB).name}`), h('button.sm', { onclick: () => C.download(outB, f.name + '_lsb.bin') }, 'Descargar')), h('div.out', text.slice(0, 3000).replace(/[^\x20-\x7e\n]/g, '·')));
  };
  const lsbBits = h('select', { style: { width: '90px' } }, [1, 2, 4].map((n) => h('option', { value: n }, n + ' bit')));
  return h('div.col', h('audio', { src: url, controls: true, style: { width: '100%' } }), wave,
    h('div.row', size, chan, maxF, h('label.row', log, 'Escala log'), h('label.row', 'Contraste', floor), h('button.sm', { onclick: () => spec.toBlob((bl) => C.download(bl, f.name + '_spectrogram.png')) }, 'Guardar PNG'), info),
    spec, h('small.mut', 'Tip: los mensajes en espectrograma suelen verse mejor con FFT 1024–4096 y ajustando el contraste.'),
    isWav ? h('div.card.col', h('h3', 'LSB de muestras (WAV PCM)'), h('div.row', lsbBits, h('button', { onclick: lsb }, 'Extraer')), lsbOut) : null);
}

// ---------- Decodificador
async function decoderTab(app, f) {
  const input = h('textarea.mono', { rows: 6, placeholder: 'Pega aquí el texto a decodificar…', value: app._decIn || '' });
  const chain = app._decChain || (app._decChain = []);
  const chainEl = h('div.chain');
  const out = h('div.out', { style: { minHeight: '80px' } });
  const outHex = h('input', { type: 'checkbox' });
  const opSel = h('select', { style: { width: '240px' } }, Object.keys(OPS).map((k) => h('option', { value: k }, k)));
  let lastOut = new Uint8Array();
  const src = () => (useFile.checked && f ? f.bytes : C.utf8enc(input.value));
  const useFile = h('input', { type: 'checkbox', disabled: !f });
  const run = async () => {
    app._decIn = input.value;
    const { out: o, steps } = await runChain(src(), chain);
    lastOut = o;
    drawChain(steps);
    const text = C.utf8dec(o.subarray(0, 200000));
    out.replaceChildren(outHex.checked ? C.toHex(o.subarray(0, 20000), ' ') : text, ...(app.flagsIn(text).length ? [h('div', { style: { marginTop: '8px' } }, flagBox(app, app.flagsIn(text)))] : []));
  };
  const drawChain = (steps = []) => chainEl.replaceChildren(...chain.map((s, i) => {
    const op = OPS[s.op];
    return h('div.chainstep' + (steps[i] && !steps[i].ok ? '.bad' : ''), h('b', `${i + 1}. ${s.op}`),
      op.arg !== undefined ? h('input', { value: s.arg ?? op.arg, style: { width: '160px' }, oninput: (e) => { s.arg = e.target.value; run(); } }) : null,
      steps[i] && !steps[i].ok ? h('small', { style: { color: 'var(--red)' } }, steps[i].err) : null, h('span.grow'),
      h('button.icon.sm', { onclick: () => { if (i) { [chain[i - 1], chain[i]] = [chain[i], chain[i - 1]]; run(); } }, title: 'Subir' }, icon('up')),
      h('button.icon.sm', { onclick: () => { chain.splice(i, 1); run(); }, title: 'Quitar' }, icon('close')));
  }), chain.length ? '' : h('small.mut', 'Agrega operaciones para encadenarlas (como CyberChef).'));
  input.oninput = run; outHex.onchange = run; useFile.onchange = run;
  const magicOut = h('div');
  const doMagic = async () => {
    magicOut.replaceChildren(h('span.spinner'), ' Probando…');
    const res = await magic(src(), app.flagRe());
    magicOut.replaceChildren(res.length ? h('table', h('tbody', res.map((r) => h('tr', h('td', { style: { width: '35%' } }, r.path.join(' → '), r.flags.length ? h('div', h('span.pill.gold', icon('flag'), 'flag')) : null), h('td.mono', r.preview.slice(0, 200)), h('td', h('button.sm', { onclick: () => { chain.splice(0, chain.length, ...r.path.map((op) => ({ op }))); run(); } }, 'Usar')))))) : h('div.mut', 'No encontré decodificaciones obvias.'));
  };
  const bruteOut = h('div');
  const caesar = () => { const r = caesarAll(src().subarray(0, 2000)); const best = Math.max(...r.map((x) => x.score)); bruteOut.replaceChildren(h('table', h('tbody', r.map((x) => h('tr', { style: x.score === best ? { background: 'var(--goldbg)', fontWeight: 700 } : null }, h('td', 'ROT' + x.n), h('td.mono', x.text.slice(0, 200))))))); };
  const xor = () => { const r = xorBrute(src().subarray(0, 4000), app.flagRe()); bruteOut.replaceChildren(h('table', h('tbody', r.map((x) => h('tr', h('td.mono', '0x' + C.hex2(x.k) + (x.k >= 32 && x.k < 127 ? ` '${String.fromCharCode(x.k)}'` : '')), h('td.mono', x.text.slice(0, 200).replace(/[^\x20-\x7e]/g, '·'))))))); };
  setTimeout(run, 0);
  return h('div.col',
    h('div.row', h('label.row', useFile, f ? `Usar el archivo cargado (${f.name})` : 'Usar archivo (carga uno arriba)')), input,
    h('div.row', opSel, h('button', { onclick: () => { chain.push({ op: opSel.value }); run(); } }, icon('plus'), 'Agregar'), h('button.primary', { onclick: doMagic }, icon('sparkle'), 'Magia'), h('button', { onclick: caesar }, 'César: todas'), h('button', { onclick: xor }, 'XOR 1 byte: fuerza bruta'), h('span.grow'), chain.length ? h('button.ghost.sm', { onclick: () => { chain.length = 0; run(); } }, 'Limpiar cadena') : null),
    chainEl,
    h('div.row', h('b', 'Salida'), h('label.row', outHex, 'ver en hex'), h('span.grow'), h('button.sm', { onclick: () => copy(C.utf8dec(lastOut), 'Salida copiada') }, 'Copiar'), h('button.sm', { onclick: () => C.download(lastOut, 'salida.bin') }, 'Descargar'), h('button.sm', { onclick: () => { app.toolFile = { name: 'salida_decodificador.bin', bytes: lastOut, type: '' }; app.go('tools', { tab: 'resumen' }); } }, 'Analizar como archivo')),
    out, magicOut, bruteOut);
}

// ---------- Hashes
async function hashTab(app, f) {
  const input = h('textarea.mono', { rows: 3, placeholder: 'Texto a hashear, o un hash para identificar/crackear' });
  const out = h('div');
  const calc = async () => {
    const b = C.utf8enc(input.value);
    const rows = [['MD5', C.md5(b)], ['SHA-1', await C.shaHex('SHA-1', b)], ['SHA-256', await C.shaHex('SHA-256', b)], ['SHA-384', await C.shaHex('SHA-384', b)], ['SHA-512', await C.shaHex('SHA-512', b)], ['CRC32', C.crc32(b).toString(16).padStart(8, '0')]];
    out.replaceChildren(h('div.card', h('h3', 'Hashes del texto'), h('table.kv', h('tbody', rows.map(([k, v]) => h('tr', h('td', k), h('td', v, ' ', h('button.sm', { onclick: () => copy(v) }, 'Copiar'))))))),
      h('div.card', h('h3', 'Si es un hash, podría ser:'), h('div', identifyHash(input.value).join(' · '))));
  };
  input.oninput = calc;
  const fileOut = h('div');
  if (f) {
    const b = f.bytes;
    fileOut.append(h('div.card', h('h3', `Hashes de ${f.name}`), h('table.kv', h('tbody', [['MD5', C.md5(b)], ['SHA-1', await C.shaHex('SHA-1', b)], ['SHA-256', await C.shaHex('SHA-256', b)], ['SHA-512', await C.shaHex('SHA-512', b)], ['CRC32', C.crc32(b).toString(16).padStart(8, '0')]].map(([k, v]) => h('tr', h('td', k), h('td', v)))))));
  }
  // Crackeo con diccionario
  const target = h('input.mono', { placeholder: 'Hash objetivo (MD5 / SHA-1 / SHA-256 / SHA-512)' });
  const crackOut = h('div');
  const crack = async () => {
    const t = target.value.trim().toLowerCase();
    const alg = { 32: 'MD5', 40: 'SHA-1', 64: 'SHA-256', 128: 'SHA-512' }[t.length];
    if (!alg || !/^[0-9a-f]+$/.test(t)) return toast('Hash no soportado (usa hex de MD5/SHA-1/SHA-256/SHA-512)', 'err');
    const wl = await pickFile('.txt,.lst,.dic,text/plain'); if (!wl) return;
    const text = await wl.text(); const words = text.split(/\r?\n/);
    crackOut.replaceChildren(h('span.spinner'), ` Probando ${words.length.toLocaleString()} palabras (${alg})…`);
    const t0 = performance.now();
    for (let i = 0; i < words.length; i++) {
      const b = C.utf8enc(words[i]);
      const hx = alg === 'MD5' ? C.md5(b) : await C.shaHex(alg, b);
      if (hx === t) return crackOut.replaceChildren(h('div.ok', 'Encontrada: ', h('code', words[i]), ` (línea ${i + 1}, ${((performance.now() - t0) / 1000).toFixed(1)} s)`));
      if (i % 20000 === 0) { crackOut.replaceChildren(h('span.spinner'), ` ${i.toLocaleString()} / ${words.length.toLocaleString()}…`); await new Promise((r) => setTimeout(r, 0)); }
    }
    crackOut.replaceChildren(h('div.err', 'No está en el diccionario.'));
  };
  return h('div.col', input, out, fileOut,
    h('div.card.col', h('h3', 'Crackear con diccionario'), h('small.mut', 'Elige un wordlist (.txt, una palabra por línea). Para listas grandes como rockyou usa hashcat/john fuera del navegador.'), h('div.row', h('div.grow', target), h('button', { onclick: crack }, 'Elegir wordlist y probar')), crackOut));
}
