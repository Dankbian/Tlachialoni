// Notas en tiempo real (tipo Google Docs) sobre la misma red P2P.
//
// Cada documento es un Y.Doc de Yjs (CRDT de texto). Cada cambio local se agrupa unos
// milisegundos y se publica como una operación firmada 'note.y' con la actualización
// binaria; el registro de operaciones ya se replica entre todos, así que las notas
// llegan a quien esté conectado en el momento y a los demás cuando se sincronicen.
// Las actualizaciones de Yjs conmutan: el orden de llegada no importa y nadie pisa a nadie.
import * as Y from 'yjs';
import { b64, unb64 } from './crypto.js';
import { h, ago } from './ui.js';
import { icon } from './icons.js';

const FLUSH_MS = 250;

// Migración de las notas viejas (campo 'notes' con "gana el último"): todos los clientes
// generan exactamente la misma inserción (mismo clientID y reloj), así que aunque varios
// la publiquen a la vez, Yjs la cuenta una sola vez y el texto no se duplica.
async function seedUpdate(docId, text) {
  const hsh = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('seed|' + docId)));
  const d = new Y.Doc();
  d.clientID = (((hsh[0] << 24) | (hsh[1] << 16) | (hsh[2] << 8) | hsh[3]) >>> 0) || 1;
  d.getText('t').insert(0, text);
  return Y.encodeStateAsUpdate(d);
}

// Texto actual de un documento (para exportar o buscar). Si nunca se editó en vivo, usa las notas viejas.
const textCache = new Map(); // doc -> [n, texto]
export function noteText(app, docId, legacy = '') {
  const list = app.store.ydocs.get(docId) || [];
  if (!list.length) return legacy || '';
  const c = textCache.get(docId);
  if (c && c[0] === list.length) return c[1];
  const d = new Y.Doc();
  Y.applyUpdate(d, Y.mergeUpdates(list.map((x) => unb64(x.u))));
  const t = d.getText('t').toString();
  textCache.set(docId, [list.length, t]);
  return t;
}

export function liveNotes(app, docId, { legacy = '', placeholder = '', rows = 14 } = {}) {
  const ydoc = new Y.Doc();
  const ytext = ydoc.getText('t');
  const applied = new Set();
  const ta = h('textarea.mono.livenotes', { rows, placeholder, spellcheck: false });
  const status = h('small.mut.livestatus');
  const editors = h('span.editors');
  let lastVal = '';
  let pending = [];
  let timer = 0;

  const pull = () => {
    const list = app.store.ydocs.get(docId) || [];
    const fresh = list.filter((x) => !applied.has(x.id));
    if (!fresh.length) return;
    fresh.forEach((x) => applied.add(x.id));
    Y.applyUpdate(ydoc, Y.mergeUpdates(fresh.map((x) => unb64(x.u))), 'remote');
  };

  const flush = async () => {
    clearTimeout(timer); timer = 0;
    if (!pending.length) return;
    const u = Y.mergeUpdates(pending); pending = [];
    const op = await app.store.create('note.y', { doc: docId, u: b64(u) });
    applied.add(op.id);
    drawStatus();
  };

  ydoc.on('update', (u, origin) => {
    if (origin === 'remote') return;
    pending.push(u);
    if (!timer) timer = setTimeout(flush, FLUSH_MS);
  });

  // Textarea -> Yjs: se aplica solo el tramo que cambió.
  ta.addEventListener('input', () => {
    const nv = ta.value, ov = lastVal;
    let s = 0; while (s < ov.length && s < nv.length && ov[s] === nv[s]) s++;
    let e = 0; while (e < ov.length - s && e < nv.length - s && ov[ov.length - 1 - e] === nv[nv.length - 1 - e]) e++;
    ydoc.transact(() => {
      if (ov.length - s - e > 0) ytext.delete(s, ov.length - s - e);
      if (nv.length - s - e > 0) ytext.insert(s, nv.slice(s, nv.length - e));
    }, 'local');
    lastVal = nv;
  });

  // Yjs -> textarea: al llegar cambios remotos, se mueve la selección para que no salte.
  ytext.observe((ev, tr) => {
    if (tr.origin === 'local') return;
    let a = ta.selectionStart, b = ta.selectionEnd, idx = 0;
    for (const d of ev.delta) {
      if (d.retain) idx += d.retain;
      else if (d.insert) { const n = d.insert.length; if (idx < a) a += n; if (idx < b) b += n; idx += n; }
      else if (d.delete) { const n = d.delete; if (idx < a) a -= Math.min(n, a - idx); if (idx < b) b -= Math.min(n, b - idx); }
    }
    const focused = document.activeElement === ta;
    ta.value = lastVal = ytext.toString();
    if (focused) ta.setSelectionRange(a, b);
  });

  const drawStatus = () => {
    const list = app.store.ydocs.get(docId) || [];
    const last = list[list.length - 1];
    status.replaceChildren(icon('refresh'), ' Se guarda y sincroniza solo, en tiempo real', last ? ` · última edición: ${app.name(last.a)} ${ago(last.t)}` : '');
  };
  const drawEditors = () => {
    const who = [];
    for (const p of app.net?.peers.values() || []) if (p.presence?.edit === docId && !who.includes(p.user)) who.push(p.user);
    editors.replaceChildren(who.length ? [icon('edit'), ' Editando ahora: ', who.map((u, i) => [i ? ', ' : '', h('b', { style: { color: app.member(u).color } }, app.name(u))])] : '');
  };

  ta.addEventListener('focus', () => app.setPresence({ edit: docId }));
  ta.addEventListener('blur', () => { flush(); app.setPresence({ edit: null }); });
  ta.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); flush(); } });
  const onY = (e) => { if (e.detail.has(docId)) { pull(); drawStatus(); } };
  const onHide = () => flush();
  app.store.addEventListener('y', onY);
  window.addEventListener('pagehide', onHide);

  // Carga inicial (y migración de notas viejas si hace falta).
  (async () => {
    if (!(app.store.ydocs.get(docId) || []).length && legacy) {
      const u = await seedUpdate(docId, legacy);
      Y.applyUpdate(ydoc, u, 'remote');
      const op = await app.store.create('note.y', { doc: docId, u: b64(u) });
      applied.add(op.id);
    }
    pull();
    ta.value = lastVal = ytext.toString();
    drawStatus();
  })();
  pull();
  ta.value = lastVal = ytext.toString();
  drawStatus(); drawEditors();

  const el = h('div.col.livebox', ta, h('div.row', status, h('span.grow'), editors));
  return {
    el,
    presence: drawEditors,
    destroy() { flush(); app.store.removeEventListener('y', onY); window.removeEventListener('pagehide', onHide); if (document.activeElement === ta) app.setPresence({ edit: null }); ydoc.destroy(); },
  };
}
