// Búsqueda global (Ctrl+K): retos, CTFs, mensajes, flags, notas y lo que ya se probó.
import { h, fmtDateTime } from '../ui.js';
import { icon } from '../icons.js';
import { noteText } from '../notes.js';

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function* candidates(app) {
  const st = app.store.state;
  const ctfName = (id) => st.ctfs.get(id)?.name || '';
  for (const c of st.ctfs.values()) if (!c.deleted) {
    yield { kind: 'CTF', ic: 'flag', title: c.name, sub: c.start ? fmtDateTime(c.start) : 'Sin fecha', text: c.name + ' ' + c.url, go: () => app.go('ctfs', { id: c.id }) };
    const n = noteText(app, 'ctf:' + c.id, c.notes);
    if (n) yield { kind: 'Notas', ic: 'note', title: 'Notas de ' + c.name, text: n, body: n, go: () => app.go('ctfs', { id: c.id, tab: 'notas' }) };
  }
  for (const c of st.chals.values()) if (!c.deleted) {
    const go = () => app.go('ctfs', { id: c.ctf, chal: c.id, tab: 'retos' });
    yield { kind: 'Reto', ic: 'puzzle', title: c.name, sub: `${c.category} · ${ctfName(c.ctf)}`, text: c.name + ' ' + c.category + ' ' + c.desc, body: c.desc, go };
    const n = noteText(app, 'chal:' + c.id, c.notes);
    if (n) yield { kind: 'Notas', ic: 'note', title: 'Notas de ' + c.name, sub: ctfName(c.ctf), text: n, body: n, go };
  }
  for (const f of st.flags.values()) if (!f.deleted) {
    yield { kind: 'Flag', ic: 'flag', title: f.flag, sub: `${st.chals.get(f.chal)?.name || 'sin reto'} · ${ctfName(f.ctf)} · ${app.name(f.a)}`, text: f.flag + ' ' + (f.note || ''), mono: true, go: () => app.go('ctfs', { id: f.ctf, tab: 'flags' }) };
  }
  for (const t of st.tried.values()) if (!t.deleted) {
    const c = st.chals.get(t.chal); if (!c || c.deleted) continue;
    yield { kind: 'Ya se probó', ic: 'note', title: t.text, sub: `${c.name} · ${app.name(t.createdBy)}`, text: t.text, go: () => app.go('ctfs', { id: c.ctf, chal: c.id, tab: 'retos' }) };
  }
  for (const [ch, list] of st.messages) for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i]; if (m.deleted) continue;
    const text = (m.text || '') + (m.file ? ' ' + m.file.name : '');
    if (!text.trim()) continue;
    yield { kind: 'Mensaje', ic: 'chat', title: app.name(m.a) + ' en ' + app.channelName(ch).replace(/^# /, '#'), sub: fmtDateTime(m.t), text, body: text, t: m.t, go: () => app.openChannel(ch, m.id) };
  }
}

// Fragmento alrededor de la coincidencia, con la parte encontrada resaltada.
function snippetEl(body, q) {
  const flat = String(body).replace(/\s+/g, ' ');
  const i = norm(flat).indexOf(q);
  if (i < 0) return h('span', flat.slice(0, 120));
  const s = Math.max(0, i - 50), e = Math.min(flat.length, i + q.length + 70);
  return h('span', s ? '…' : '', flat.slice(s, i), h('mark', flat.slice(i, i + q.length)), flat.slice(i + q.length, e), e < flat.length ? '…' : '');
}

const ORDER = { Reto: 0, CTF: 1, Flag: 2, 'Ya se probó': 3, Notas: 4, Mensaje: 5 };

export function openSearch(app) {
  if (document.querySelector('.searchbg')) return document.querySelector('.searchbg input').focus();
  const input = h('input.searchin', { placeholder: 'Busca retos, flags, mensajes, notas…', autocomplete: 'off', spellcheck: false });
  const results = h('div.sresults');
  let items = [], sel = 0;
  const close = () => { bg.remove(); document.removeEventListener('keydown', key, true); };
  const pick = (i) => { const it = items[i]; if (!it) return; close(); it.go(); };
  const draw = () => {
    const q = norm(input.value.trim());
    if (q.length < 2) {
      items = [];
      results.replaceChildren(h('div.shint', icon('search'), h('span', 'Escribe al menos 2 letras. Usa las flechas para moverte y Enter para abrir.')));
      return;
    }
    const found = [];
    for (const c of candidates(app)) {
      const n = norm(c.text), ti = norm(c.title);
      if (!n.includes(q) && !ti.includes(q)) continue;
      c.score = (ti.startsWith(q) ? 0 : ti.includes(q) ? 1 : 2) * 10 + (ORDER[c.kind] ?? 9);
      found.push(c);
      if (found.length > 400) break;
    }
    found.sort((a, b) => a.score - b.score || (b.t || 0) - (a.t || 0));
    items = found.slice(0, 40);
    sel = Math.min(sel, Math.max(0, items.length - 1));
    results.replaceChildren(...(items.length ? items.map((it, i) => h('button.sres' + (i === sel ? '.act' : ''), { onmouseenter: () => { sel = i; mark(); }, onclick: () => pick(i) },
      h('span.sic', icon(it.ic)),
      h('div.grow', h('div.stitle' + (it.mono ? '.mono' : ''), it.title), it.body && norm(it.body).includes(q) && !norm(it.title).includes(q) ? h('div.ssnip', snippetEl(it.body, q)) : null, it.sub ? h('small.mut', it.sub) : null),
      h('span.pill', it.kind))) : [h('div.shint', 'Sin resultados para "' + input.value.trim() + '".')]),
    found.length > items.length ? h('div.shint', `Mostrando 40 de ${found.length}. Escribe más para afinar.`) : '');
  };
  const mark = () => { [...results.querySelectorAll('.sres')].forEach((b, i) => b.classList.toggle('act', i === sel)); results.querySelectorAll('.sres')[sel]?.scrollIntoView({ block: 'nearest' }); };
  const key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(sel); }
  };
  let t;
  input.addEventListener('input', () => { clearTimeout(t); sel = 0; t = setTimeout(draw, 80); });
  document.addEventListener('keydown', key, true);
  const bg = h('div.modal-bg.searchbg', { onmousedown: (e) => { if (e.target === bg) close(); } },
    h('div.modal.searchbox', h('div.sbar', icon('search'), input, h('kbd', 'Esc')), results));
  document.body.append(bg);
  draw();
  input.focus();
}
