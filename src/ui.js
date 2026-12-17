import { icon } from './icons.js';
// Mini utilidades de DOM.
// append/replaceChildren ignoran null/false y aplanan arreglos (cómodo para hijos condicionales).
for (const m of ['append', 'replaceChildren', 'prepend']) {
  for (const proto of [Element.prototype, DocumentFragment.prototype]) {
    const orig = proto[m];
    proto[m] = function (...kids) { return orig.apply(this, kids.flat(Infinity).filter((x) => x != null && x !== false)); };
  }
}
export function h(tag, attrs, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (attrs != null && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c instanceof Node ? c : document.createTextNode(String(c))); };
  kids.forEach(add);
  return el;
}
export const $ = (sel, root = document) => root.querySelector(sel);

export function toast(msg, kind = 'info', ms = 3200) {
  let box = $('#toasts');
  if (!box) { box = h('div#toasts'); box.id = 'toasts'; document.body.append(box); }
  const ic = { ok: 'check', err: 'warning', flag: 'flag' }[kind] || 'info';
  const t = h('div.toast.' + kind, h('span.ti', icon(ic)), h('span.tm', msg));
  box.append(t);
  setTimeout(() => { t.classList.add('leaving'); setTimeout(() => t.remove(), 300); }, ms);
}

export function modal(title, body, actions = []) {
  return new Promise((resolve) => {
    const close = (v) => { bg.remove(); document.removeEventListener('keydown', esc); resolve(v); };
    const esc = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', esc);
    const bg = h('div.modal-bg', { onmousedown: (e) => { if (e.target === bg) close(null); } },
      h('div.modal', h('div.modal-head', h('h3', title), h('button.icon', { onclick: () => close(null), title: 'Cerrar' }, icon('close'))),
        h('div.modal-body', body),
        actions.length ? h('div.modal-actions', actions.map((a) => h('button' + (a.primary ? '.primary' : a.danger ? '.danger' : ''), {
          onclick: async () => { const v = a.value ? await a.value() : a.label; if (v !== undefined) close(v); },
        }, a.label))) : null));
    document.body.append(bg);
    setTimeout(() => bg.querySelector('input,textarea,select')?.focus(), 30);
  });
}
export async function confirmBox(msg, label = 'Sí', danger = true) {
  return (await modal('Confirmar', h('p', msg), [{ label: 'Cancelar', value: () => null }, { label, danger, primary: !danger, value: () => true }])) === true;
}

// Formulario rápido: campos [{name,label,type,value,options,placeholder}]
export async function formBox(title, fields, okLabel = 'Guardar') {
  const inputs = {};
  const body = h('form.form', { onsubmit: (e) => { e.preventDefault(); body.closest('.modal').querySelector('.modal-actions .primary').click(); } },
    fields.map((f) => {
      let input;
      if (f.type === 'textarea') input = h('textarea', { rows: f.rows || 4, placeholder: f.placeholder || '', value: f.value ?? '' });
      else if (f.type === 'select') input = h('select', f.options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: v === f.value }, l); }));
      else input = h('input', { type: f.type || 'text', placeholder: f.placeholder || '', value: f.value ?? '', autocomplete: 'off' });
      inputs[f.name] = input;
      return h('label', h('span', f.label), input, f.hint ? h('small', f.hint) : null);
    }), h('button', { type: 'submit', style: { display: 'none' } }));
  return modal(title, body, [{ label: 'Cancelar', value: () => null }, { label: okLabel, primary: true, value: () => Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value])) }]);
}

export async function copy(text, what = 'Copiado') {
  try { await navigator.clipboard.writeText(text); toast(what, 'ok', 1500); }
  catch { const t = h('textarea', { value: text }); document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); toast(what, 'ok', 1500); }
}

export const fmtTime = (t) => new Date(t).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
export const fmtDate = (t) => new Date(t).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
export const fmtDateTime = (t) => `${fmtDate(t)} ${fmtTime(t)}`;
export function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'ahora'; if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`; return fmtDate(t);
}

// Markdown mínimo y seguro para el chat: ```bloques```, `código`, **negrita**, enlaces, @menciones.
// opts.mention(nombre) -> 'me' | 'other' | null decide si un @nombre se resalta.
export function richText(text, opts = {}) {
  const frag = document.createDocumentFragment();
  const parts = text.split(/```(?:\w+\n)?([\s\S]*?)```/g);
  parts.forEach((p, i) => {
    if (i % 2) { frag.append(h('pre.code', p.replace(/^\n|\n$/g, ''))); return; }
    p.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|https?:\/\/[^\s<>"']+|@[A-Za-z0-9_.-]{2,24})/g).forEach((seg) => {
      if (!seg) return;
      if (seg[0] === '@') {
        const kind = opts.mention?.(seg.slice(1).replace(/[.]+$/, ''));
        frag.append(kind ? h('span.mention' + (kind === 'me' ? '.me' : ''), seg) : seg);
        return;
      }
      if (/^`[^`]+`$/.test(seg)) frag.append(h('code', seg.slice(1, -1)));
      else if (/^\*\*.+\*\*$/.test(seg)) frag.append(h('b', seg.slice(2, -2)));
      else if (/^https?:\/\//.test(seg)) frag.append(h('a', { href: seg, target: '_blank', rel: 'noopener noreferrer' }, seg));
      else frag.append(seg);
    });
  });
  return frag;
}

export function fileDrop(el, onFile) {
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag'); });
  el.addEventListener('dragleave', () => el.classList.remove('drag'));
  el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('drag'); const f = e.dataTransfer.files[0]; if (f) onFile(f); });
}
export function pickFile(accept) {
  return new Promise((res) => { const i = h('input', { type: 'file', accept: accept || '', onchange: () => res(i.files[0] || null) }); i.click(); });
}
