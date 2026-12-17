import { icon } from '../icons.js';
import { h, toast, formBox, confirmBox, copy, modal, fmtDateTime, ago } from '../ui.js';
import { avatar } from '../app.js';
import { messageList, composer, shareFile, typingLine } from './chat.js';
import { download } from '../tools/common.js';
import { pickFile } from '../ui.js';
import { EMBLEM } from '../logo.js';
import { liveNotes, noteText } from '../notes.js';
import { summaryTab, exportZip } from './summary.js';

export const CATS = ['web', 'crypto', 'forense', 'estego', 'reversing', 'pwn', 'osint', 'misc', 'hardware', 'redes', 'blockchain', 'mobile'];
export const STATUS = { todo: ['Pendiente', ''], progress: ['En progreso', 'blue'], solved: ['Resuelto', 'jade'], skip: ['Descartado', 'red'] };
// Resultado de un intento en "Ya se probó"
export const TRIED = { no: ['No funcionó', 'close', 'red'], pista: ['Da una pista', 'bulb', 'gold'], si: ['Funcionó', 'check', 'jade'] };
const uid = (p) => p + crypto.randomUUID().replace(/-/g, '').slice(0, 12);

export function ctfPhase(c) {
  const now = Date.now();
  const s = c.start ? new Date(c.start).getTime() : null, e = c.end ? new Date(c.end).getTime() : null;
  if (s && now < s) return ['Próximo', 'gold'];
  if (e && now > e) return ['Terminado', ''];
  if (s) return ['En curso', 'jade'];
  return ['Sin fecha', ''];
}
const toLocalInput = (v) => v || '';

// Pide ayuda activa (de alguien) en un reto no resuelto.
export const helpers = (c) => (c && c.status !== 'solved' ? Object.entries(c.help || {}) : []);

// Cambia el estado; al marcarlo resuelto registra quién y cuándo (para el resumen).
export async function setStatus(app, c, status) {
  if (c.status === status) return;
  const f = { status };
  if (status === 'solved') { f.solvedBy = app.me; f.solvedAt = Date.now(); }
  await app.store.create('chal.set', { id: c.id, f });
  if (status === 'solved') {
    if (c.working?.[app.me]) await app.store.create('work', { chal: c.id, on: false });
    if (c.help?.[app.me]) await app.store.create('help', { chal: c.id, on: false });
  }
}

async function editCtf(app, c) {
  const v = await formBox(c ? 'Editar CTF' : 'Nuevo CTF', [
    { name: 'name', label: 'Nombre del CTF', value: c?.name || '', placeholder: 'p. ej. picoCTF 2027' },
    { name: 'url', label: 'URL de la plataforma', value: c?.url || '', placeholder: 'https://…' },
    { name: 'start', label: 'Inicio', type: 'datetime-local', value: toLocalInput(c?.start) },
    { name: 'end', label: 'Fin', type: 'datetime-local', value: toLocalInput(c?.end), hint: 'Con las fechas aparece la cuenta regresiva y los avisos de cierre.' },
    { name: 'format', label: 'Formato de flag (regex, opcional)', value: c?.format || '', placeholder: 'picoCTF\\{[^}]+\\}', hint: 'Se usa para detectar flags automáticamente en el chat y herramientas.' },
    { name: 'teamName', label: 'Nombre/usuario del equipo en ese CTF (opcional)', value: c?.teamName || '' },
  ], c ? 'Guardar' : 'Crear');
  if (!v) return null;
  if (!v.name.trim()) { toast('Ponle nombre', 'err'); return null; }
  if (v.format) { try { new RegExp(v.format); } catch { toast('Regex inválida en formato de flag', 'err'); return null; } }
  if (v.start && v.end && v.end <= v.start) { toast('El fin tiene que ser después del inicio', 'err'); return null; }
  const id = c?.id || uid('c');
  await app.store.create('ctf.set', { id, f: { name: v.name.trim(), url: v.url.trim(), start: v.start, end: v.end, format: v.format.trim(), teamName: v.teamName.trim() } });
  return id;
}

async function editChal(app, ctfId, c) {
  const v = await formBox(c ? 'Editar reto' : 'Nuevo reto', [
    { name: 'name', label: 'Nombre del reto', value: c?.name || '' },
    { name: 'category', label: 'Categoría', type: 'select', options: CATS, value: c?.category || 'misc' },
    { name: 'points', label: 'Puntos', type: 'number', value: c?.points ?? '' },
    { name: 'desc', label: 'Descripción / enunciado', type: 'textarea', value: c?.desc || '', rows: 5 },
  ], c ? 'Guardar' : 'Agregar');
  if (!v) return null;
  if (!v.name.trim()) { toast('Ponle nombre', 'err'); return null; }
  const id = c?.id || uid('r');
  await app.store.create('chal.set', { id, f: { ctf: ctfId, name: v.name.trim(), category: v.category, points: +v.points || 0, desc: v.desc, ...(c ? {} : { status: 'todo' }) } });
  return id;
}

async function askHelp(app, c) {
  if (c.help?.[app.me]) { await app.store.create('help', { chal: c.id, on: false }); toast('Listo, ya no apareces pidiendo ayuda', 'ok'); return; }
  const v = await formBox('Pedir ayuda en "' + c.name + '"', [
    { name: 'note', label: '¿En qué te atoraste? (opcional)', type: 'textarea', rows: 3, placeholder: 'p. ej. ya saqué el binario pero no sé qué cifrado usa' },
  ], 'Pedir ayuda');
  if (!v) return;
  await app.store.create('help', { chal: c.id, on: true, note: v.note.trim() });
  if (!c.working?.[app.me]) await app.store.create('work', { chal: c.id, on: true });
  toast('Se avisó al equipo', 'ok');
}

export function ctfView(app, params) {
  const el = h('div.page');
  let view;
  const v = { el, update: (k) => view?.update?.(k), unmount: () => view?.unmount?.() };
  const show = () => { view = params.id ? ctfDetail(app, params.id, params) : ctfList(app); el.replaceChildren(view.el); };
  v.mount = show;
  return v;
}

function ctfList(app) {
  const el = h('div');
  const update = (kind) => {
    if (kind === 'presence') return;
    const st = app.store.state;
    const ctfs = [...st.ctfs.values()].filter((c) => !c.deleted).sort((a, b) => (b.start || '').localeCompare(a.start || ''));
    const flagsBy = {}; for (const f of st.flags.values()) if (!f.deleted) flagsBy[f.ctf] = (flagsBy[f.ctf] || 0) + 1;
    const chalsBy = {}; for (const c of st.chals.values()) if (!c.deleted) { const x = (chalsBy[c.ctf] ||= [0, 0, 0, 0]); x[0]++; if (c.status === 'solved') { x[1]++; x[2] += c.points || 0; } if (helpers(c).length) x[3]++; }
    el.replaceChildren(
      h('div.pagehead', h('h2', icon('flag'), 'CTFs'), h('span.grow'), h('button.primary', { onclick: async () => { const id = await editCtf(app); if (id) app.go('ctfs', { id }); } }, icon('plus'), 'Nuevo CTF')),
      ctfs.length ? h('div.grid', ctfs.map((c) => {
        const [ph, col] = ctfPhase(c); const ch = chalsBy[c.id] || [0, 0, 0, 0];
        return h('div.card.ctfcard', { onclick: () => app.go('ctfs', { id: c.id }) },
          h('div.row', h('h3', { style: { margin: 0 } }, c.name), h('span.grow'), h('span.pill.' + col, ph)),
          h('small.mut', c.start ? `${fmtDateTime(c.start)} → ${c.end ? fmtDateTime(c.end) : '?'}` : 'Sin fechas'),
          c.end ? h('div', h('span.pill.clock', { 'data-clock': c.id })) : null,
          h('div.row', { style: { marginTop: '12px', gap: '18px' } },
            h('div', h('div.stat', flagsBy[c.id] || 0), h('small.mut', 'flags')),
            h('div', h('div.stat', `${ch[1]}/${ch[0]}`), h('small.mut', 'retos resueltos')),
            h('div', h('div.stat', ch[2]), h('small.mut', 'puntos'))),
          ch[3] ? h('div.helpnote', icon('warning'), ` ${ch[3]} reto${ch[3] > 1 ? 's' : ''} con petición de ayuda`) : null);
      })) : h('div.empty', h('img.emblem', { src: EMBLEM, alt: '' }), h('p', 'No hay CTFs registrados todavía.'), h('button.primary', { onclick: async () => { const id = await editCtf(app); if (id) app.go('ctfs', { id }); } }, 'Registrar el primero')));
    app.tickClocks?.();
  };
  update();
  return { el, update };
}

function ctfDetail(app, id, params) {
  const el = h('div');
  let tab = params.tab || app._ctfTab || 'retos';
  let selChal = params.chal || null;
  const filter = { q: '', cat: '' };
  let panel = null;
  let ctfNotes = null;
  let dragging = false, dirtyWhileDragging = false;
  const content = h('div');

  const header = () => {
    const c = app.store.state.ctfs.get(id);
    if (!c || c.deleted) return h('div.empty', 'Este CTF no existe o fue eliminado. ', h('button', { onclick: () => app.go('ctfs') }, 'Volver'));
    const [ph, col] = ctfPhase(c);
    return h('div',
      h('div.pagehead', h('button.ghost', { onclick: () => app.go('ctfs'), title: 'Volver' }, icon('left')), h('h2', c.name), h('span.pill.' + col, ph), c.end ? h('span.pill.clock', { 'data-clock': id }) : null, h('span.grow'),
        h('button', { onclick: () => app.go('chat', { channel: 'ctf:' + id }) }, icon('chat'), 'Canal'),
        h('button', { onclick: () => app.addFlagDialog({ ctf: id }) }, icon('flag'), 'Flag'),
        h('button', { onclick: () => editCtf(app, c) }, icon('edit'), 'Editar'),
        h('button', { onclick: () => exportDialog(app, id) }, icon('download'), 'Exportar'),
        h('button.danger', { onclick: async () => { if (await confirmBox(`¿Eliminar el CTF "${c.name}"? Se ocultará para todo el equipo.`)) { await app.store.create('ctf.set', { id, f: { deleted: true } }); app.go('ctfs'); } }, title: 'Eliminar CTF' }, icon('trash'))),
      h('div.row.mut', { style: { marginTop: '-8px', marginBottom: '12px' } },
        c.url ? h('a.meta', { href: c.url, target: '_blank', rel: 'noopener noreferrer' }, icon('globe'), c.url) : null,
        c.start ? h('span.meta', icon('calendar'), `${fmtDateTime(c.start)} → ${c.end ? fmtDateTime(c.end) : '?'}`) : null,
        c.format ? h('span', 'Formato: ', h('code', c.format)) : null,
        c.teamName ? h('span', 'Equipo: ', h('b', c.teamName)) : null),
      h('div.tabs', [['retos', 'Lista'], ['tablero', 'Tablero'], ['flags', 'Flags'], ['notas', 'Notas del CTF'], ['resumen', 'Resumen']].map(([k, l]) =>
        h('button' + (tab === k ? '.act' : ''), { onclick: () => { tab = k; app._ctfTab = k; draw(); } }, l))));
  };

  const allChals = () => [...app.store.state.chals.values()].filter((c) => c.ctf === id && !c.deleted);
  const filtered = () => allChals().filter((c) => (!filter.cat || c.category === filter.cat) && (!filter.q || (c.name + ' ' + c.desc).toLowerCase().includes(filter.q.toLowerCase())));
  const select = (cid) => { selChal = cid; draw(); };

  // Barra de filtros común a la lista y al tablero.
  const toolbar = (redraw) => {
    const all = allChals();
    const solved = all.filter((c) => c.status === 'solved');
    const q = h('input', { placeholder: 'Filtrar retos…', value: filter.q, oninput: (e) => { filter.q = e.target.value; redraw(); } });
    const cat = h('select', { onchange: (e) => { filter.cat = e.target.value; draw(); } }, h('option', { value: '' }, 'Todas las categorías'), CATS.map((c) => h('option', { value: c, selected: filter.cat === c }, c)));
    return h('div.row', { style: { marginBottom: '12px' } }, h('button.primary', { onclick: async () => { const cid = await editChal(app, id); if (cid) select(cid); } }, icon('plus'), 'Reto'),
      h('div', { style: { width: '190px' } }, q), h('div', { style: { width: '180px' } }, cat), h('span.grow'),
      h('span.mut', `${solved.length}/${all.length} resueltos · ${solved.reduce((a, c) => a + (c.points || 0), 0)} pts`));
  };

  const badges = (c) => {
    const hp = helpers(c);
    const tried = [...app.store.state.tried.values()].filter((t) => t.chal === c.id && !t.deleted).length;
    return [hp.length ? h('span.pill.red.helppill', { title: hp.map(([u, x]) => app.name(u) + (x.note ? ': ' + x.note : '')).join('\n') }, icon('warning'), 'Ayuda') : null,
      tried ? h('span.pill', { title: tried + ' intentos registrados en "Ya se probó"' }, icon('note'), tried) : null];
  };

  const chalTable = () => {
    let tbl;
    const table = () => {
      const rows = filtered().sort((a, b) => (a.status === 'solved') - (b.status === 'solved') || (helpers(b).length > 0) - (helpers(a).length > 0) || a.category.localeCompare(b.category) || a.points - b.points || a.name.localeCompare(b.name));
      return rows.length ? h('table', h('thead', h('tr', h('th', 'Reto'), h('th', 'Cat.'), h('th', 'Pts'), h('th', 'Estado'), h('th', 'Trabajando'))),
        h('tbody', rows.map((c) => {
          const [l, col] = STATUS[c.status] || STATUS.todo;
          return h('tr.click' + (helpers(c).length ? '.needhelp' : ''), { onclick: () => select(c.id), style: selChal === c.id ? { background: 'var(--bg3)' } : null },
            h('td', h('div.row', { style: { gap: '6px' } }, h('b', c.name), badges(c))), h('td', h('span.pill', c.category)), h('td', c.points || ''), h('td', h('span.pill.' + col, l)),
            h('td', h('div.row', { style: { gap: '3px' } }, Object.keys(c.working || {}).map((u) => avatar(u, 22)))));
        }))) : h('div.empty', allChals().length ? 'Nada coincide con el filtro.' : 'Agrega los retos del CTF para repartirse el trabajo.');
    };
    tbl = table();
    return h('div', toolbar(() => { const n = table(); tbl.replaceWith(n); tbl = n; }), tbl);
  };

  // Tablero kanban: arrastrar una tarjeta a otra columna cambia el estado del reto.
  const boardView = () => {
    let board;
    const make = () => {
      const list = filtered();
      return h('div.kanban', Object.entries(STATUS).map(([st, [label, col]]) => {
        const cards = list.filter((c) => (c.status || 'todo') === st)
          .sort((a, b) => (helpers(b).length > 0) - (helpers(a).length > 0) || a.category.localeCompare(b.category) || a.points - b.points || a.name.localeCompare(b.name));
        const colEl = h('div.kcol', { 'data-st': st },
          h('div.khead', h('span.pill.' + col, label), h('span.grow'), h('small.mut', `${cards.length} · ${cards.reduce((a, c) => a + (c.points || 0), 0)} pts`)),
          h('div.kcards', cards.map((c) => h('div.kcard' + (selChal === c.id ? '.sel' : '') + (helpers(c).length ? '.needhelp' : ''), {
            draggable: true, tabIndex: 0, 'data-id': c.id, title: 'Arrástralo a otra columna para cambiar su estado',
            onclick: () => select(c.id),
            onkeydown: (e) => { if (e.key === 'Enter') select(c.id); },
            ondragstart: (e) => { dragging = true; e.dataTransfer.setData('text/plain', c.id); e.dataTransfer.effectAllowed = 'move'; e.currentTarget.classList.add('dragging'); },
            ondragend: (e) => { e.currentTarget.classList.remove('dragging'); dragging = false; if (dirtyWhileDragging) { dirtyWhileDragging = false; draw(); } },
          },
            h('div.row', { style: { gap: '6px' } }, h('b.grow', c.name), c.points ? h('small.pts', c.points) : null),
            h('div.row', { style: { gap: '5px', marginTop: '6px' } }, h('span.pill', c.category), badges(c), h('span.grow'),
              h('div.row', { style: { gap: '2px' } }, Object.keys(c.working || {}).map((u) => avatar(u, 20))))))),
          cards.length ? null : h('div.kempty', 'Suelta aquí'));
        colEl.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; colEl.classList.add('over'); });
        colEl.addEventListener('dragleave', (e) => { if (!colEl.contains(e.relatedTarget)) colEl.classList.remove('over'); });
        colEl.addEventListener('drop', async (e) => {
          e.preventDefault(); colEl.classList.remove('over');
          const c = app.store.state.chals.get(e.dataTransfer.getData('text/plain'));
          dragging = false;
          if (c) { await setStatus(app, c, st); if (st === 'solved') toast(`"${c.name}" marcado como resuelto`, 'ok'); }
        });
        return colEl;
      }));
    };
    board = make();
    return h('div', toolbar(() => { const n = make(); board.replaceWith(n); board = n; }), board,
      h('small.mut', { style: { display: 'block', marginTop: '8px' } }, 'Arrastra las tarjetas entre columnas. Al soltar en "Resuelto" se registra quién y cuándo lo resolvió.'));
  };

  const flagsTab = () => {
    const st = app.store.state;
    const flags = [...st.flags.values()].filter((f) => f.ctf === id && !f.deleted).sort((a, b) => b.t - a.t);
    return h('div',
      h('div.row', { style: { marginBottom: '10px' } }, h('button.primary', { onclick: () => app.addFlagDialog({ ctf: id }) }, icon('plus'), 'Registrar flag'), h('span.grow'), flags.length ? h('button', { onclick: () => copy(flags.map((f) => f.flag).join('\n'), 'Flags copiadas') }, icon('copy'), 'Copiar todas') : null),
      flags.length ? h('table', h('thead', h('tr', h('th', 'Flag'), h('th', 'Reto'), h('th', 'Quién'), h('th', 'Cuándo'), h('th', ''))),
        h('tbody', flags.map((f) => h('tr',
          h('td', h('div.flagtxt', f.flag), f.note ? h('small.mut', f.note) : null),
          h('td', f.chal ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); tab = 'retos'; selChal = f.chal; draw(); } }, st.chals.get(f.chal)?.name || '?') : h('span.mut', '—')),
          h('td', h('span', { style: { color: app.member(f.a).color } }, app.name(f.a))),
          h('td', h('small', fmtDateTime(f.t))),
          h('td', h('div.row', h('button.sm', { onclick: () => copy(f.flag, 'Flag copiada') }, 'Copiar'), h('button.sm.icon', { title: 'Eliminar', onclick: async () => { if (await confirmBox('¿Eliminar esta flag del registro?')) app.store.create('flag.del', { id: f.id }); } }, icon('trash')))))))) : h('div.empty', icon('flag', 'big'), h('p', 'Sin flags todavía. ¡A darle!')));
  };

  const headBox = h('div');
  const leftBox = h('div.grow');
  const split = h('div.split', leftBox);
  el.append(headBox, content);
  const closePanel = () => { panel?.destroy(); panel?.el.remove(); panel = null; selChal = null; app.setPresence({ chal: null }); draw(); };
  const draw = () => {
    headBox.replaceChildren(header());
    const st = app.store.state;
    if (tab !== 'notas' && ctfNotes) { ctfNotes.destroy(); ctfNotes = null; }
    if (tab === 'retos' || tab === 'tablero') {
      leftBox.replaceChildren(tab === 'retos' ? chalTable() : boardView());
      split.classList.toggle('boardsplit', tab === 'tablero');
      const c = selChal && st.chals.get(selChal);
      if (c && !c.deleted) {
        if (!panel || panel.id !== selChal) { panel?.destroy(); panel?.el.remove(); panel = chalPanel(app, selChal, closePanel); split.append(panel.el); }
        else panel.update();
      } else if (panel) { panel.destroy(); panel.el.remove(); panel = null; }
      if (content.firstChild !== split) content.replaceChildren(split);
    } else {
      if (panel) { panel.destroy(); panel.el.remove(); panel = null; }
      if (tab === 'flags') content.replaceChildren(flagsTab());
      else if (tab === 'resumen') content.replaceChildren(summaryTab(app, id));
      else if (!ctfNotes) {
        ctfNotes = liveNotes(app, 'ctf:' + id, { legacy: st.ctfs.get(id)?.notes || '', placeholder: 'Credenciales del CTF, reglas, links útiles, ideas… Todos pueden escribir a la vez.', rows: 18 });
        content.replaceChildren(ctfNotes.el);
      }
    }
    app.tickClocks?.();
  };
  draw();
  return {
    el,
    update: (kind) => {
      if (kind === 'presence') { panel?.presence(); ctfNotes?.presence(); return; }
      if (dragging) { dirtyWhileDragging = true; return; }
      const a = document.activeElement;
      if (a && leftBox.contains(a) && a.tagName === 'INPUT') return;
      if (tab === 'notas') return headBox.replaceChildren(header());
      draw();
    },
    unmount: () => { panel?.destroy(); ctfNotes?.destroy(); app.setPresence({ chal: null }); },
  };
}

function chalPanel(app, chalId, onClose) {
  const el = h('div.panel.card', { style: { display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: 'calc(100vh - 140px)', overflow: 'auto' } });
  const top = h('div.col');
  const viewers = h('small.mut.viewers');
  const triedList = h('div.col.triedlist');
  const list = messageList(app, 'chal:' + chalId, { onReply: (m) => comp.reply(m) });
  list.el.style.maxHeight = '320px'; list.el.style.minHeight = '120px'; list.el.style.padding = '6px 0';
  const typing = typingLine(app, 'chal:' + chalId);
  const comp = composer(app, 'chal:' + chalId, { placeholder: 'Discusión del reto… (@ para mencionar)' });
  comp.el.style.padding = '8px 0 0';
  const c0 = app.store.state.chals.get(chalId);
  const notes = liveNotes(app, 'chal:' + chalId, { legacy: c0?.notes || '', placeholder: 'Pasos, comandos, ideas, writeup… Todos pueden escribir a la vez.', rows: 10 });
  app.setPresence({ chal: chalId });

  // "Ya se probó": el campo vive fuera del redibujado para no perder lo que se escribe.
  const triedIn = h('input', { placeholder: 'Qué probaste (p. ej. "rockyou contra el zip")' });
  const triedRes = h('select', { style: { width: 'auto' } }, Object.entries(TRIED).map(([k, [l]]) => h('option', { value: k }, l)));
  const addTried = async () => {
    const text = triedIn.value.trim(); if (!text) return triedIn.focus();
    await app.store.create('tried.set', { id: uid('t'), f: { chal: chalId, text: text.slice(0, 500), res: triedRes.value } });
    triedIn.value = ''; triedIn.focus();
  };
  triedIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addTried(); } });

  const drawTried = () => {
    const items = [...app.store.state.tried.values()].filter((t) => t.chal === chalId && !t.deleted).sort((a, b) => b.createdAt - a.createdAt);
    triedList.replaceChildren(items.length ? items.map((t) => {
      const [l, ic, col] = TRIED[t.res] || TRIED.no;
      const next = { no: 'pista', pista: 'si', si: 'no' }[t.res] || 'no';
      return h('div.tried.' + col,
        h('button.icon.sm.tres', { title: l + ' (clic para cambiar)', onclick: () => app.store.create('tried.set', { id: t.id, f: { res: next } }) }, icon(ic)),
        h('div.grow', h('div', t.text), h('small.mut', `${app.name(t.createdBy)} · ${ago(t.createdAt)} · ${l}`)),
        t.createdBy === app.me ? h('button.icon.sm', { title: 'Borrar', onclick: () => app.store.create('tried.set', { id: t.id, f: { deleted: true } }) }, icon('trash')) : null);
    }) : h('small.mut', 'Nadie ha registrado intentos. Anótalos aquí para que nadie repita lo mismo.'));
  };

  const drawViewers = () => {
    const who = [];
    for (const p of app.net?.peers.values() || []) if (p.presence?.chal === chalId && p.presence?.view === 'ctfs' && !who.includes(p.user)) who.push(p.user);
    viewers.replaceChildren(who.length ? [icon('eye'), ' También viendo este reto: ', who.map((u, i) => [i ? ', ' : '', h('b', { style: { color: app.member(u).color } }, app.name(u))])] : '');
  };

  const drawTop = () => {
    const st = app.store.state; const c = st.chals.get(chalId); if (!c) return;
    const working = !!c.working?.[app.me];
    const helping = !!c.help?.[app.me];
    const hp = helpers(c);
    const flags = [...st.flags.values()].filter((f) => f.chal === chalId && !f.deleted);
    const statusSel = h('select', { style: { width: 'auto' }, onchange: (e) => setStatus(app, c, e.target.value) }, Object.entries(STATUS).map(([k, [l]]) => h('option', { value: k, selected: c.status === k }, l)));
    top.replaceChildren(
      h('div.row', h('h3', { style: { margin: 0 } }, c.name), h('span.grow'), h('button.icon', { onclick: onClose, title: 'Cerrar' }, icon('close'))),
      h('div.row', h('span.pill', c.category), c.points ? h('span.pill.gold', c.points + ' pts') : null, statusSel,
        h('button.sm' + (working ? '.primary' : ''), { onclick: async () => { await app.store.create('work', { chal: chalId, on: !working }); if (!working && c.status === 'todo') setStatus(app, c, 'progress'); } }, working ? [icon('pause'), 'Dejar de trabajar'] : [icon('target'), 'Trabajar en esto']),
        c.status !== 'solved' ? h('button.sm' + (helping ? '.danger' : ''), { onclick: () => askHelp(app, c) }, icon('warning'), helping ? 'Ya no necesito ayuda' : 'Pedir ayuda') : null,
        h('button.sm', { onclick: () => editChal(app, c.ctf, c) }, icon('edit'), 'Editar'),
        h('button.sm.icon', { title: 'Eliminar reto', onclick: async () => { if (await confirmBox(`¿Eliminar el reto "${c.name}"?`)) { await app.store.create('chal.set', { id: chalId, f: { deleted: true } }); onClose(); } } }, icon('trash'))),
      hp.length ? h('div.helpbanner', h('div.grow', hp.map(([u, x]) => h('div', h('b', app.name(u)), ' pide ayuda ', h('small.mut', ago(x.t)), x.note ? h('div.helpq', x.note) : null))),
        hp.some(([u]) => u !== app.me) && !working ? h('button.sm.primary', { onclick: async () => { await app.store.create('work', { chal: chalId, on: true }); toast('Te sumaste al reto', 'ok'); } }, icon('target'), 'Le entro') : null) : null,
      Object.keys(c.working || {}).length ? h('small.mut', 'Trabajando: ', Object.keys(c.working).map((u) => app.name(u)).join(', ')) : null,
      viewers,
      c.status === 'solved' && c.solvedBy ? h('small.mut', icon('check'), ` Resuelto por ${app.name(c.solvedBy)}${c.solvedAt ? ' · ' + fmtDateTime(c.solvedAt) : ''}`) : null,
      c.desc ? h('div.out', { style: { maxHeight: '160px', fontFamily: 'inherit' } }, c.desc) : null,
      h('div.col', h('b.sect', icon('flag'), 'Flags'), flags.length ? flags.map((f) => h('div.row', h('span.flagtxt.grow', f.flag), h('small.mut', app.name(f.a)), h('button.sm', { onclick: () => copy(f.flag, 'Flag copiada') }, 'Copiar'))) : h('small.mut', 'Aún sin flag.'),
        h('div.row', h('button.sm.primary', { onclick: () => app.addFlagDialog({ ctf: c.ctf, chal: chalId }) }, icon('plus'), 'Registrar flag'), h('button.sm', { onclick: async () => { const f = await pickFile(); if (f) shareFile(app, 'chal:' + chalId, f, 'Archivo del reto'); } }, icon('clip'), 'Subir archivo del reto'))));
    drawViewers();
    drawTried();
  };
  drawTop();
  el.append(top,
    h('div.col', h('b.sect', icon('note'), 'Ya se probó'), h('div.row', h('div.grow', triedIn), triedRes, h('button.sm', { onclick: addTried }, icon('plus'), 'Anotar')), triedList),
    h('b.sect', icon('edit'), 'Notas / writeup (en tiempo real)'), notes.el,
    h('b.sect', icon('chat'), 'Discusión'), list.el, typing.el, comp.el);
  list.render(true);
  app.markRead('chal:' + chalId);
  return {
    id: chalId, el,
    update: () => { drawTop(); list.render(); app.markRead('chal:' + chalId); },
    presence: () => { drawViewers(); notes.presence(); typing.update(); },
    destroy: () => { notes.destroy(); comp.destroy?.(); },
  };
}

async function exportDialog(app, id) {
  const r = await modal('Exportar writeup', h('div.col',
    h('p.mut', 'El ZIP incluye el writeup en Markdown con las notas, lo que se probó, las flags y la discusión de cada reto, más los archivos e imágenes compartidos (los que ya están en este navegador).')),
  [{ label: 'Solo .md', value: () => 'md' }, { label: 'Writeup completo (.zip)', primary: true, value: () => 'zip' }]);
  if (r === 'md') download(writeupMd(app, id).md, `${safeName(app.store.state.ctfs.get(id).name)}_writeup.md`, 'text/markdown');
  if (r === 'zip') { toast('Armando el ZIP…'); await exportZip(app, id); }
}

export const safeName = (s) => s.replace(/[^\w.-]+/g, '_');

// Writeup en Markdown. Con withFiles, enlaza los adjuntos dentro de la carpeta adjuntos/.
export function writeupMd(app, id, { withChat = false, fileName = null } = {}) {
  const st = app.store.state; const c = st.ctfs.get(id);
  const chals = [...st.chals.values()].filter((x) => x.ctf === id && !x.deleted).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  const flags = [...st.flags.values()].filter((f) => f.ctf === id && !f.deleted);
  const files = [];
  const fileRef = (meta) => { const n = fileName?.(meta); if (!n) return `\`${meta.name}\``; files.push(meta); return /^image\//.test(meta.type || '') ? `![${meta.name}](${n})` : `[${meta.name}](${n})`; };
  const chatMd = (ch) => (st.messages.get(ch) || []).filter((m) => !m.deleted).map((m) =>
    `- **${app.name(m.a)}** (${fmtDateTime(m.t)}): ${m.text ? m.text.replace(/\n/g, '\n  ') : ''}${m.file ? (m.text ? ' ' : '') + (m.file.voice ? `nota de voz ${fileRef(m.file)}` : fileRef(m.file)) : ''}`).join('\n');
  let md = `# ${c.name}\n\n- Equipo: Tlachialoyan CTF Team${c.teamName ? ` (${c.teamName})` : ''}\n- URL: ${c.url || '-'}\n- Fechas: ${c.start || '?'} → ${c.end || '?'}\n- Retos resueltos: ${chals.filter((x) => x.status === 'solved').length}/${chals.length}\n- Exportado desde Tlachialoni\n\n`;
  const ctfNotes = noteText(app, 'ctf:' + id, c.notes);
  if (ctfNotes) md += `## Notas generales\n\n${ctfNotes}\n\n`;
  md += `## Flags\n\n| Reto | Flag | Quién |\n|---|---|---|\n` + flags.map((f) => `| ${st.chals.get(f.chal)?.name || '-'} | \`${f.flag}\` | ${app.name(f.a)} |`).join('\n') + '\n\n';
  for (const ch of chals) {
    md += `## [${ch.category}] ${ch.name}${ch.points ? ` (${ch.points} pts)` : ''} — ${STATUS[ch.status]?.[0] || ''}\n\n`;
    if (ch.status === 'solved' && ch.solvedBy) md += `Resuelto por ${app.name(ch.solvedBy)}${ch.solvedAt ? ` (${fmtDateTime(ch.solvedAt)})` : ''}\n\n`;
    if (ch.desc) md += `> ${ch.desc.replace(/\n/g, '\n> ')}\n\n`;
    const n = noteText(app, 'chal:' + ch.id, ch.notes);
    if (n) md += `${n}\n\n`;
    const tried = [...st.tried.values()].filter((t) => t.chal === ch.id && !t.deleted);
    if (tried.length) md += `**Ya se probó:**\n\n` + tried.map((t) => `- ${TRIED[t.res]?.[0] || ''}: ${t.text} (${app.name(t.createdBy)})`).join('\n') + '\n\n';
    const fl = flags.filter((f) => f.chal === ch.id); if (fl.length) md += fl.map((f) => `**Flag:** \`${f.flag}\``).join('\n') + '\n\n';
    if (withChat) { const d = chatMd('chal:' + ch.id); if (d) md += `### Discusión\n\n${d}\n\n`; }
  }
  if (withChat) { const d = chatMd('ctf:' + id); if (d) md += `## Canal del CTF\n\n${d}\n`; }
  return { md, files };
}
