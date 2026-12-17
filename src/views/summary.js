// Resumen del CTF: cifras, puntos acumulados en el tiempo, avance por categoría,
// aporte de cada miembro y línea de tiempo. También arma el writeup completo en ZIP.
import { h, fmtDateTime, fmtTime, toast } from '../ui.js';
import { icon } from '../icons.js';
import { fileGet } from '../db.js';
import { utf8enc, crc32 } from '../tools/common.js';
import { writeupMd, safeName, helpers } from './ctfs.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); kids.forEach((k) => k && e.append(k)); return e; };
const tsOf = (v) => (v ? new Date(v).getTime() : null);

function collect(app, id) {
  const st = app.store.state; const ctf = st.ctfs.get(id);
  const chals = [...st.chals.values()].filter((c) => c.ctf === id && !c.deleted);
  const solved = chals.filter((c) => c.status === 'solved').map((c) => ({ c, t: c.solvedAt || c.updatedAt, by: c.solvedBy || c.updatedBy })).sort((a, b) => a.t - b.t);
  const flags = [...st.flags.values()].filter((f) => f.ctf === id && !f.deleted);
  const chalIds = new Set(chals.map((c) => c.id));
  const tried = [...st.tried.values()].filter((t) => chalIds.has(t.chal) && !t.deleted);
  const chans = ['ctf:' + id, ...chals.map((c) => 'chal:' + c.id)];
  const msgs = chans.flatMap((ch) => (st.messages.get(ch) || []).filter((m) => !m.deleted));
  return { ctf, chals, solved, flags, tried, msgs };
}

export function summaryTab(app, id) {
  const d = collect(app, id);
  const pts = d.solved.reduce((a, s) => a + (s.c.points || 0), 0);
  const totalPts = d.chals.reduce((a, c) => a + (c.points || 0), 0);
  const tip = h('div.charttip', { role: 'status' });
  const tile = (value, label, sub) => h('div.card.tile', h('div.stat', value), h('small.mut', label), sub ? h('small.tilesub', sub) : null);

  const members = {};
  const m = (u) => (members[u] ||= { solved: 0, pts: 0, flags: 0, msgs: 0, tried: 0 });
  for (const s of d.solved) if (s.by) { m(s.by).solved++; m(s.by).pts += s.c.points || 0; }
  for (const f of d.flags) m(f.a).flags++;
  for (const x of d.msgs) m(x.a).msgs++;
  for (const t of d.tried) m(t.createdBy).tried++;
  const memberRows = Object.entries(members).sort((a, b) => b[1].pts - a[1].pts || b[1].solved - a[1].solved || b[1].flags - a[1].flags);

  const events = [
    ...d.solved.map((s) => ({ t: s.t, who: s.by, what: ['Resolvió ', h('b', s.c.name)], pts: s.c.points || 0 })),
    ...d.flags.map((f) => ({ t: f.t, who: f.a, what: ['Registró una flag', f.chal ? [' en ', h('b', app.store.state.chals.get(f.chal)?.name || '?')] : null], pts: null })),
  ].sort((a, b) => a.t - b.t);

  const chartBox = h('div.chartbox');
  const el = h('div.col.summary', { style: { gap: '14px' } },
    h('div.tiles',
      tile(`${d.solved.length}/${d.chals.length}`, 'retos resueltos'),
      tile(pts, 'puntos', totalPts ? `de ${totalPts} posibles` : null),
      tile(d.flags.length, 'flags registradas'),
      tile(d.tried.length, 'intentos anotados'),
      tile(d.chals.filter((c) => helpers(c).length).length, 'retos pidiendo ayuda ahora')),
    h('div.card.col', h('h3', icon('wave'), 'Puntos acumulados'), h('small.mut', 'Cada escalón es un reto resuelto. Pasa el mouse para ver el detalle.'), chartBox, tip),
    h('div.split2',
      h('div.card.col', h('h3', icon('box'), 'Avance por categoría'), categoryBars(d)),
      h('div.card.col', h('h3', icon('team'), 'Aporte de cada miembro'), memberRows.length
        ? h('table', h('thead', h('tr', h('th', 'Miembro'), h('th', 'Resueltos'), h('th', 'Puntos'), h('th', 'Flags'), h('th', 'Mensajes'), h('th', 'Intentos'))),
          h('tbody', memberRows.map(([u, x]) => h('tr', h('td', h('b', { style: { color: app.member(u).color } }, app.name(u))), h('td', x.solved), h('td', x.pts), h('td', x.flags), h('td', x.msgs), h('td', x.tried)))))
        : h('small.mut', 'Todavía no hay actividad en este CTF.'))),
    h('div.card.col', h('h3', icon('calendar'), 'Línea de tiempo'), events.length
      ? h('table', h('thead', h('tr', h('th', 'Cuándo'), h('th', 'Quién'), h('th', 'Qué'), h('th', 'Puntos'))),
        h('tbody', events.map((e) => h('tr', h('td', h('small', fmtDateTime(e.t))), h('td', h('span', { style: { color: app.member(e.who).color } }, app.name(e.who))), h('td', e.what), h('td', e.pts ? '+' + e.pts : '')))))
      : h('small.mut', 'Aquí aparecerán los retos resueltos y las flags en orden.')));

  // La gráfica se dibuja con el ancho real del contenedor.
  const ro = new ResizeObserver(() => { if (chartBox.clientWidth) drawChart(app, d, chartBox, tip); });
  ro.observe(chartBox);
  return el;
}

function niceMax(v) { if (v <= 0) return 10; const p = 10 ** Math.floor(Math.log10(v)); for (const k of [1, 2, 2.5, 5, 10]) if (k * p >= v) return k * p; return 10 * p; }

function drawChart(app, d, box, tip) {
  const W = box.clientWidth, H = 230, L = 46, R = 70, T = 14, B = 30;
  if (!d.solved.length) { box.replaceChildren(h('div.empty', { style: { padding: '30px' } }, 'Cuando el equipo resuelva retos, aquí se verá cómo suben los puntos.')); return; }
  let acc = 0;
  const pts = d.solved.map((s) => ({ ...s, total: (acc += s.c.points || 0) }));
  const t0 = Math.min(tsOf(d.ctf.start) ?? pts[0].t, pts[0].t);
  const endCtf = tsOf(d.ctf.end);
  const t1 = Math.max(pts[pts.length - 1].t, Math.min(endCtf ?? Date.now(), Date.now())) || t0 + 1;
  const yMax = niceMax(acc);
  const x = (t) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L - R);
  const y = (v) => T + (1 - v / yMax) * (H - T - B);
  const g = svg('svg', { width: W, height: H, class: 'chart', role: 'img', 'aria-label': `Puntos acumulados: ${acc} puntos en ${pts.length} retos resueltos` });
  // cuadrícula y eje Y (4 divisiones limpias)
  for (let i = 0; i <= 4; i++) {
    const v = (yMax / 4) * i;
    g.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }));
    const t = svg('text', { x: L - 8, y: y(v) + 4, class: 'tick', 'text-anchor': 'end' }); t.textContent = String(Math.round(v)); g.append(t);
  }
  // eje X: inicio y fin
  const span = t1 - t0;
  const fmtX = (t) => (span > 36 * 3600e3 ? new Date(t).toLocaleDateString('es-MX', { day: '2-digit', month: 'short' }) + ' ' : '') + fmtTime(t);
  for (const [t, anchor] of [[t0, 'start'], [t1, 'end']]) { const e = svg('text', { x: x(t), y: H - 8, class: 'tick', 'text-anchor': anchor }); e.textContent = fmtX(t); g.append(e); }
  // escalones
  let dPath = `M${x(t0)},${y(0)}`;
  let prev = 0;
  for (const p of pts) { dPath += ` L${x(p.t)},${y(prev)} L${x(p.t)},${y(p.total)}`; prev = p.total; }
  dPath += ` L${x(t1)},${y(prev)}`;
  g.append(svg('path', { d: dPath + ` L${x(t1)},${y(0)} Z`, class: 'area' }));
  g.append(svg('path', { d: dPath, class: 'line' }));
  for (const p of pts) g.append(svg('circle', { cx: x(p.t), cy: y(p.total), r: 4, class: 'dot' }));
  // etiqueta solo en el final
  const lab = svg('text', { x: x(t1) + 8, y: y(prev) + 4, class: 'endlabel' }); lab.textContent = `${prev} pts`; g.append(lab);
  // capa de interacción: línea guía que salta al reto más cercano
  const cross = svg('line', { y1: T, y2: H - B, class: 'cross', visibility: 'hidden' });
  const hot = svg('circle', { r: 6, class: 'hot', visibility: 'hidden' });
  const hit = svg('rect', { x: L, y: T, width: W - L - R, height: H - T - B, fill: 'transparent', tabindex: 0 });
  g.append(cross, hot, hit);
  let idx = pts.length - 1;
  const show = (i) => {
    idx = Math.max(0, Math.min(pts.length - 1, i));
    const p = pts[idx];
    cross.setAttribute('x1', x(p.t)); cross.setAttribute('x2', x(p.t)); cross.setAttribute('visibility', 'visible');
    hot.setAttribute('cx', x(p.t)); hot.setAttribute('cy', y(p.total)); hot.setAttribute('visibility', 'visible');
    tip.replaceChildren(h('b', `${p.total} pts`), h('div', `+${p.c.points || 0} · ${p.c.name}`), h('small.mut', `${app.name(p.by)} · ${fmtDateTime(p.t)}`));
    tip.style.display = 'block';
    const bx = box.getBoundingClientRect(), px = x(p.t);
    tip.style.left = Math.min(bx.width - 190, Math.max(0, px + 12)) + 'px';
    tip.style.top = (y(p.total) + 10) + 'px';
  };
  const hide = () => { cross.setAttribute('visibility', 'hidden'); hot.setAttribute('visibility', 'hidden'); tip.style.display = 'none'; };
  hit.addEventListener('pointermove', (e) => {
    const r = g.getBoundingClientRect(); const mx = e.clientX - r.left;
    let best = 0, bd = Infinity; pts.forEach((p, i) => { const dd = Math.abs(x(p.t) - mx); if (dd < bd) { bd = dd; best = i; } });
    show(best);
  });
  hit.addEventListener('pointerleave', hide);
  hit.addEventListener('focus', () => show(idx));
  hit.addEventListener('blur', hide);
  hit.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') show(idx - 1); if (e.key === 'ArrowRight') show(idx + 1); });
  box.replaceChildren(g);
  box.append(tip);
}

function categoryBars(d) {
  const tip = h('div.charttip', { role: 'status' });
  const by = {};
  for (const c of d.chals) { const x = (by[c.category] ||= { n: 0, s: 0, pts: 0, tot: 0 }); x.n++; x.tot += c.points || 0; if (c.status === 'solved') { x.s++; x.pts += c.points || 0; } }
  const rows = Object.entries(by).sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]));
  if (!rows.length) return h('small.mut', 'Sin retos todavía.');
  return h('div.catbars', tip, rows.map(([cat, x]) => {
    const bar = h('div.cbar', { tabIndex: 0 }, h('div.cfill', { style: { width: (x.s / x.n) * 100 + '%' } }));
    const on = () => { tip.replaceChildren(h('b', `${x.s} de ${x.n} resueltos`), h('div', cat), h('small.mut', `${x.pts} de ${x.tot} pts`)); tip.style.display = 'block'; const r = bar.getBoundingClientRect(), p = tip.offsetParent?.getBoundingClientRect(); if (p) { tip.style.left = (r.right - p.left - 180) + 'px'; tip.style.top = (r.bottom - p.top + 6) + 'px'; } };
    const off = () => { tip.style.display = 'none'; };
    bar.addEventListener('pointerenter', on); bar.addEventListener('pointerleave', off); bar.addEventListener('focus', on); bar.addEventListener('blur', off);
    return h('div.catrow', h('span.cname', cat), bar, h('span.cval', `${x.s}/${x.n}`));
  }));
}

// ---------- ZIP (sin compresión, suficiente para texto e imágenes ya comprimidas) ----------
function dosTime(d) { return [((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff, (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff]; }
export function zipStore(entries) {
  const parts = [], central = []; let off = 0;
  const [tm, dt] = dosTime(new Date());
  for (const { name, data } of entries) {
    const nb = utf8enc(name), crc = crc32(data) >>> 0;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, tm, true); lh.setUint16(12, dt, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, nb.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), nb, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, tm, true); ch.setUint16(14, dt, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, nb.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), nb);
    off += 30 + nb.length + data.length;
  }
  const csize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, csize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

export async function exportZip(app, id) {
  const st = app.store.state;
  const chals = [...st.chals.values()].filter((c) => c.ctf === id && !c.deleted);
  const chans = ['ctf:' + id, ...chals.map((c) => 'chal:' + c.id)];
  const metas = new Map();
  for (const ch of chans) for (const m of st.messages.get(ch) || []) if (!m.deleted && m.file) metas.set(m.file.hash, m.file);
  const recs = new Map();
  for (const [hash] of metas) { const r = await fileGet(hash); if (r) recs.set(hash, r); }
  const pathOf = (meta) => (recs.has(meta.hash) ? `adjuntos/${meta.hash.slice(0, 8)}-${safeName(meta.name)}` : null);
  const { md } = writeupMd(app, id, { withChat: true, fileName: pathOf });
  const entries = [{ name: 'writeup.md', data: utf8enc(md) }];
  for (const [hash, r] of recs) entries.push({ name: pathOf(metas.get(hash)), data: new Uint8Array(await r.blob.arrayBuffer()) });
  const blob = zipStore(entries);
  const a = h('a', { href: URL.createObjectURL(blob), download: `${safeName(st.ctfs.get(id).name)}_writeup.zip` }); a.click();
  const missing = metas.size - recs.size;
  toast(`ZIP listo: writeup + ${recs.size} archivo${recs.size === 1 ? '' : 's'}` + (missing ? ` (faltan ${missing} que nunca se descargaron en este navegador)` : ''), 'ok', 6000);
}
