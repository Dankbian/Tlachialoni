import { icon } from '../icons.js';
import { h, toast, confirmBox, fmtTime, fmtDate, richText, pickFile, copy } from '../ui.js';
import { avatar } from '../app.js';
import { fileGet, filePut } from '../db.js';
import { sha256Hex, sealFile, openFile } from '../crypto.js';
import { fmtSize } from '../tools/common.js';

const MAX_FILE = 64 * 1024 * 1024;

// Reacciones con iconos propios (sin emojis).
export const REACT_ICONS = { ok: ['check', 'De acuerdo'], like: ['thumb', 'Me gusta'], idea: ['bulb', 'Buena idea'], eye: ['eye', 'Lo reviso'], star: ['star', 'Excelente'], question: ['question', 'Tengo dudas'] };
const MENTION_ALL = ['todos', 'equipo'];

const snippet = (m) => (m ? (m.deleted ? 'mensaje eliminado' : m.text ? m.text.replace(/\s+/g, ' ').slice(0, 90) : m.file?.voice ? 'Nota de voz' : m.file ? 'Archivo: ' + m.file.name : '') : 'mensaje no disponible');

// Lista de mensajes reutilizable (chat general, canal de CTF, hilo de un reto).
export function messageList(app, ch, { ctfId, onReply, focus } = {}) {
  const el = h('div.msgs');
  const cards = new Map(); // id del mensaje -> tarjeta de archivo (se reusa: no corta un audio que suena)
  let lastSig = null;
  let pendingFocus = focus || null;
  const render = (force) => {
    const st = app.store.state;
    const list = st.messages.get(ch) || [];
    let rs = 0; for (const m of list) { const r = st.reacts.get(m.id); if (r) rs += JSON.stringify(r).length; }
    const sig = list.length + ':' + list.filter((m) => m.deleted).length + ':' + (list[list.length - 1]?.id || '') + ':' + rs;
    if (!force && sig === lastSig) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80 || lastSig === null;
    lastSig = sig;
    const byId = new Map(list.map((m) => [m.id, m]));
    const cx = ctfId || (ch.startsWith('ctf:') ? ch.slice(4) : ch.startsWith('chal:') ? st.chals.get(ch.slice(5))?.ctf : null);
    const out = []; let prev = null, prevDay = '';
    for (const m of list) {
      const day = fmtDate(m.t);
      if (day !== prevDay) { out.push(h('div.daysep', day)); prevDay = day; prev = null; }
      const cont = prev && prev.a === m.a && m.t - prev.t < 5 * 60000 && !m.reply;
      out.push(renderMsg(app, m, cont, cx, cards, { byId, onReply, scrollTo }));
      prev = m;
    }
    if (!list.length) out.push(h('div.empty', icon('chat', 'big'), h('p', 'Aún no hay mensajes. ¡Rompe el hielo!')));
    el.replaceChildren(...out);
    if (pendingFocus && scrollTo(pendingFocus)) pendingFocus = null;
    else if (atBottom) el.scrollTop = el.scrollHeight;
  };
  // Lleva a un mensaje y lo resalta un momento.
  function scrollTo(id) {
    const t = el.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!t) return false;
    t.scrollIntoView({ block: 'center' });
    t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash');
    return true;
  }
  return { el, render, scrollTo };
}

function renderMsg(app, m, cont, ctfId, cards, { byId, onReply, scrollTo }) {
  const mem = app.member(m.a);
  const st = app.store.state;
  const mentionKind = (name) => { const u = name.toLowerCase(); if (u === app.me || MENTION_ALL.includes(u)) return 'me'; return app.dir.members[u] && !app.dir.members[u].removed ? 'other' : null; };
  const orig = m.reply ? byId.get(m.reply) : null;
  const reacts = st.reacts.get(m.id) || {};
  const chips = Object.entries(REACT_ICONS).map(([k, [ic, label]]) => {
    const users = Object.keys(reacts[k] || {});
    if (!users.length) return null;
    const mine = users.includes(app.me);
    return h('button.rchip' + (mine ? '.mine' : ''), { title: `${label}: ${users.map((u) => app.name(u)).join(', ')}`, onclick: () => app.store.create('react', { msg: m.id, k, on: !mine }) }, icon(ic), users.length);
  }).filter(Boolean);
  const body = h('div.body',
    cont ? null : h('div', h('span.who', { style: { color: mem.color } }, mem.name), h('small.mut', fmtTime(m.t))),
    m.reply ? h('div.quote', { title: 'Ir al mensaje', onclick: () => scrollTo?.(m.reply) }, icon('reply'), h('b', orig ? app.name(orig.a) : '…'), h('span', snippet(orig))) : null,
    m.locked ? h('i.mut.lockedmsg', icon('lock'), ' Mensaje cifrado: se abre en cuanto llegue el directorio completo') :
    m.bad ? h('i.mut.lockedmsg', icon('warning'), ' No se pudo descifrar este mensaje') :
    m.deleted ? h('i.mut', 'mensaje eliminado') : h('div.txt' + (!m.deleted && m.a !== app.me && app.mentionsMe(m.text) ? '.mentioned' : ''), richText(m.text, { mention: mentionKind })),
    m.file ? (cards.get(m.id) || cards.set(m.id, fileCard(app, m.file)).get(m.id)) : null,
    !m.deleted && m.text ? app.flagsIn(m.text, ctfId).map((f) => h('span.flaghit', icon('flag'), h('span.fv', f), h('button.sm', { onclick: () => app.addFlagDialog({ ctf: ctfId, flag: f }) }, icon('plus'), 'Registrar'), h('button.sm', { onclick: () => copy(f, 'Flag copiada') }, icon('copy'), 'Copiar'))) : null,
    chips.length ? h('div.rchips', chips) : null);
  const picker = h('div.rpicker', Object.entries(REACT_ICONS).map(([k, [ic, label]]) => h('button.icon.sm', { title: label, onclick: () => { picker.classList.remove('open'); const mine = !!reacts[k]?.[app.me]; app.store.create('react', { msg: m.id, k, on: !mine }); } }, icon(ic))));
  const actions = m.deleted ? h('div.actions') : h('div.actions',
    onReply ? h('button.icon.sm', { title: 'Responder', onclick: () => onReply(m) }, icon('reply')) : null,
    m.dm ? null : h('span.rwrap', h('button.icon.sm', { title: 'Reaccionar', onclick: (e) => { e.stopPropagation(); document.querySelectorAll('.rpicker.open').forEach((p) => p !== picker && p.classList.remove('open')); picker.classList.toggle('open'); } }, icon('smile')), picker),
    m.a === app.me ? h('button.icon.sm', { title: 'Eliminar', onclick: async () => { if (await confirmBox('¿Eliminar este mensaje?')) app.store.create('msg.del', { id: m.id }); } }, icon('trash')) : null);
  return h('div.msg' + (cont ? '.cont' : ''), { 'data-id': m.id, title: new Date(m.t).toLocaleString('es-MX') }, avatar(m.a), body, actions);
}
document.addEventListener('click', (e) => { if (!e.target.closest?.('.rwrap')) document.querySelectorAll('.rpicker.open').forEach((p) => p.classList.remove('open')); });

// "Krane está escribiendo…" (sale de la presencia que comparten los compañeros).
export function typingLine(app, ch) {
  const el = h('div.typing');
  const update = () => {
    const now = Date.now(), who = [];
    for (const p of app.net?.peers.values() || []) if (p.presence?.typing === ch && now - (p.presence.tt || 0) < 6000 && !who.includes(p.user)) who.push(p.user);
    el.replaceChildren(who.length ? [h('span.tdots', h('i'), h('i'), h('i')), h('span', who.map((u) => app.name(u)).join(', ') + (who.length > 1 ? ' están escribiendo…' : ' está escribiendo…'))] : '');
  };
  const born = Date.now();
  const timer = setInterval(() => { if (!el.isConnected && Date.now() - born > 3000) clearInterval(timer); else update(); }, 1000);
  update();
  return { el, update };
}

export function fileCard(app, meta) {
  const card = h('div.filecard');
  if (meta.voice) card.classList.add('voicecard');
  const draw = async () => {
    let rec = await fileGet(meta.hash);
    if (rec && meta.k) {
      try { rec = { ...rec, blob: new Blob([await openFile(new Uint8Array(await rec.blob.arrayBuffer()), meta.k, meta.iv)], { type: meta.type || '' }) }; }
      catch { card.replaceChildren(h('i.mut', icon('warning'), ' No se pudo descifrar el archivo')); return; }
    }
    const isImg = /^image\//.test(meta.type || '');
    const isAudio = /^audio\//.test(meta.type || '');
    if (meta.voice) {
      if (rec) card.replaceChildren(audioPlayer(rec.blob, meta), h('button.icon.sm', { title: 'Descargar', onclick: () => saveBlob(rec.blob, meta.name) }, icon('download')));
      else {
        const btn = h('button.sm', { onclick: () => fetchIt() }, icon('download'), 'Obtener');
        card.replaceChildren(h('span.playbtn.off', icon('mic')), h('div.col', { style: { gap: '2px' } }, h('b', 'Nota de voz'), h('small.mut', fmtDur(meta.dur || 0) + ' · ' + fmtSize(meta.size))), btn);
        const fetchIt = async () => {
          btn.disabled = true; btn.textContent = 'Descargando…';
          try { await app.net.fetchFile(meta, (p) => { btn.textContent = `${Math.round(p * 100)}%`; }); draw(); }
          catch (e) { btn.disabled = false; btn.textContent = 'Reintentar'; toast(e.message, 'err'); }
        };
        if (app.net?.peers.size) fetchIt();
      }
      return;
    }
    const info = h('div', h('div.fname', icon(meta.k ? 'lock' : 'clip'), h('b', meta.name)), h('small.mut', fmtSize(meta.size) + (meta.k ? ' · cifrado de extremo a extremo' : ' · sha256 ' + meta.hash.slice(0, 12) + '…')));
    if (rec) {
      const url = URL.createObjectURL(rec.blob);
      card.replaceChildren(h('div.col', isImg ? h('img', { src: url, alt: meta.name }) : null, isAudio ? audioPlayer(rec.blob, meta) : null, info,
        h('div.row', h('button.sm', { onclick: () => { const a = h('a', { href: url, download: meta.name }); a.click(); } }, icon('download'), 'Descargar'),
          h('button.sm', { onclick: async () => app.openInTools({ name: meta.name, type: meta.type, bytes: new Uint8Array(await rec.blob.arrayBuffer()) }) }, icon('search'), 'Analizar'))));
    } else {
      const btn = h('button.sm', { onclick: () => fetchIt() }, 'Obtener de un compañero');
      card.replaceChildren(h('div.col', info, h('div.row', btn)));
      const fetchIt = async () => {
        btn.disabled = true; btn.textContent = 'Descargando…';
        try { await app.net.fetchFile(meta, (p) => { btn.textContent = `Descargando ${Math.round(p * 100)}%`; }); draw(); }
        catch (e) { btn.disabled = false; btn.textContent = 'Reintentar'; toast(e.message, 'err'); }
      };
      if ((meta.esize || meta.size) < 8 * 1024 * 1024 && app.net?.peers.size) fetchIt();
    }
  };
  draw();
  return card;
}

export function composer(app, ch, { placeholder = 'Escribe un mensaje…  (Enter envía, Shift+Enter salto de línea, @ menciona)' } = {}) {
  const ta = h('textarea', { rows: 1, placeholder });
  let replyTo = null;
  const replyBar = h('div.replybar');
  const suggest = h('div.mentions');
  let sugg = [], sel = 0;
  const autosize = () => { ta.style.height = 'auto'; ta.style.height = Math.min(200, ta.scrollHeight) + 'px'; };
  const setReply = (m) => {
    replyTo = m || null;
    replyBar.replaceChildren(m ? [icon('reply'), h('span', 'Respondiendo a ', h('b', app.name(m.a)), ': ', snippet(m)), h('span.grow'), h('button.icon.sm', { title: 'Cancelar respuesta', onclick: () => setReply(null) }, icon('close'))] : '');
    replyBar.classList.toggle('on', !!m);
    if (m) ta.focus();
  };
  const send = async () => {
    const text = ta.value.trim(); if (!text) return;
    ta.value = ''; autosize(); closeSuggest();
    const d = { ch, text };
    if (replyTo) d.reply = replyTo.id;
    setReply(null);
    app.setPresence({ typing: null });
    if (ch.startsWith('dm:')) {
      try { await app.sendDm(ch, { text, reply: d.reply || null }); }
      catch (e) { ta.value = text; autosize(); toast(e.message, 'err', 5000); }
      return;
    }
    await app.store.create('msg', d);
  };
  // Autocompletado de @menciones
  const closeSuggest = () => { sugg = []; suggest.classList.remove('open'); };
  const drawSuggest = () => {
    suggest.replaceChildren(...sugg.map(([u, name], i) => h('button' + (i === sel ? '.act' : ''), { onmousedown: (e) => { e.preventDefault(); pick(i); } }, u === 'todos' ? icon('team') : avatar(u, 20), h('span', name), u === 'todos' ? h('small.mut', 'avisa a todo el equipo') : null)));
    suggest.classList.toggle('open', sugg.length > 0);
  };
  const query = () => { const before = ta.value.slice(0, ta.selectionStart); const m = before.match(/(^|\s)@([A-Za-z0-9_.-]*)$/); return m ? m[2] : null; };
  const updateSuggest = () => {
    const q = query();
    if (q === null) return closeSuggest();
    const ql = q.toLowerCase();
    sugg = [...Object.entries(app.dir.members).filter(([u, m]) => !m.removed && u !== app.me).map(([u, m]) => [u, m.name]), ['todos', 'todos']]
      .filter(([u, name]) => u.startsWith(ql) || name.toLowerCase().startsWith(ql)).slice(0, 7);
    sel = 0; drawSuggest();
  };
  const pick = (i) => {
    const [, name] = sugg[i]; const pos = ta.selectionStart;
    const before = ta.value.slice(0, pos).replace(/@([A-Za-z0-9_.-]*)$/, '@' + name + ' ');
    ta.value = before + ta.value.slice(pos); ta.setSelectionRange(before.length, before.length);
    closeSuggest(); autosize(); ta.focus();
  };
  let lastTyping = 0;
  ta.addEventListener('input', () => {
    autosize(); updateSuggest();
    if (ta.value.trim() && Date.now() - lastTyping > 2500) { lastTyping = Date.now(); app.setPresence({ typing: ch, tt: lastTyping }); }
    if (!ta.value.trim()) { lastTyping = 0; app.setPresence({ typing: null }); }
  });
  ta.addEventListener('click', updateSuggest);
  ta.addEventListener('blur', () => setTimeout(closeSuggest, 150));
  ta.addEventListener('keydown', (e) => {
    if (sugg.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % sugg.length; return drawSuggest(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + sugg.length) % sugg.length; return drawSuggest(); }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return pick(sel); }
      if (e.key === 'Escape') { e.preventDefault(); return closeSuggest(); }
    }
    if (e.key === 'Escape' && replyTo) { e.preventDefault(); return setReply(null); }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  ta.addEventListener('paste', async (e) => { const f = [...(e.clipboardData?.files || [])][0]; if (f) { e.preventDefault(); await shareFile(app, ch, f); } });
  const attach = h('button.icon', { title: 'Adjuntar archivo (máx 64 MB)', onclick: async () => { const f = await pickFile(); if (f) shareFile(app, ch, f); } }, icon('clip'));
  const sendBtn = h('button.primary', { onclick: send }, 'Enviar', icon('go'));
  const row = h('div.crow');
  const mic = h('button.icon.mic', { title: 'Grabar nota de voz (máx 5 min)', onclick: () => recordVoice(app, ch, row, () => { row.replaceChildren(attach, mic, ta, sendBtn); ta.focus(); }) }, icon('mic'));
  row.append(attach, mic, ta, sendBtn);
  const el = h('div.composer', suggest, replyBar, row);
  el.addEventListener('dragover', (e) => e.preventDefault());
  el.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) shareFile(app, ch, f); });
  return { el, focus: () => ta.focus(), reply: setReply, destroy: () => { if (lastTyping) app.setPresence({ typing: null }); } };
}

export async function shareFile(app, ch, file, text = '', extra = {}) {
  if (file.size > MAX_FILE) return toast('Máximo 64 MB por archivo', 'err');
  const buf = await file.arrayBuffer();
  if (ch.startsWith('dm:')) {
    // En privado el archivo viaja cifrado: los demás pueden guardarlo y reenviarlo, pero no abrirlo.
    const { ct, k, iv } = await sealFile(new Uint8Array(buf));
    const hash = await sha256Hex(ct);
    await filePut({ hash, name: 'cifrado.bin', type: 'application/octet-stream', size: ct.length, blob: new Blob([ct]) });
    try { await app.sendDm(ch, { text, file: { hash, name: file.name, size: file.size, esize: ct.length, type: file.type || '', k, iv, ...extra } }); }
    catch (e) { toast(e.message, 'err', 5000); }
    return;
  }
  const hash = await sha256Hex(buf);
  await filePut({ hash, name: file.name, type: file.type, size: file.size, blob: new Blob([buf], { type: file.type }) });
  await app.store.create('msg', { ch, text, file: { hash, name: file.name, size: file.size, type: file.type || '', ...extra } });
  if (!extra.voice) toast('Archivo compartido (se transfiere P2P a quien lo abra)', 'ok');
}

export function chatView(app, params) {
  let channel = params.channel || app._lastChannel || 'general';
  const chanEl = h('div.channels');
  const head = h('div.pagehead', { style: { padding: '12px 18px', margin: 0, borderBottom: '1px solid var(--line)' } });
  const main = h('div.chatmain');
  const el = h('div.chat', chanEl, main);
  let list, comp, typing;

  const channels = () => {
    const ctfs = [...app.store.state.ctfs.values()].filter((c) => !c.deleted).sort((a, b) => (b.start || '').localeCompare(a.start || ''));
    return [['general', '# general'], ...ctfs.map((c) => ['ctf:' + c.id, '# ' + c.name]), ...dms().map(([u, ch]) => [ch, app.name(u)])];
  };
  // Conversaciones privadas: con quien ya hay mensajes primero (lo más reciente arriba), luego el resto del equipo.
  const dms = () => {
    const last = (ch) => { const l = app.store.state.messages.get(ch); return l?.length ? l[l.length - 1].t : 0; };
    return Object.entries(app.dir.members).filter(([u, m]) => u !== app.me && !m.removed)
      .map(([u]) => [u, app.dmChannel(u)]).sort((a, b) => last(b[1]) - last(a[1]) || a[0].localeCompare(b[0]));
  };
  const drawChannels = () => {
    const online = app.net?.onlineUsers() || new Set();
    chanEl.replaceChildren(h('small.mut.chsect', 'CANALES'), ...channels().filter(([id]) => !id.startsWith('dm:')).map(([id, name]) => {
      const n = id === channel ? 0 : app.unread(id);
      const men = id === channel ? 0 : app.unreadMentions(id);
      return h('button' + (id === channel ? '.act' : ''), { onclick: () => select(id) }, icon('hash'), h('span', name.replace(/^# /, '')), men ? h('span.badge.at', { title: 'Te mencionaron' }, '@' + men) : n ? h('span.badge', n) : null);
    }),
    h('small.mut.chsect', { title: 'Cifrados de extremo a extremo: solo los ven las dos personas' }, 'MENSAJES DIRECTOS ', icon('lock')),
    ...dms().map(([u, ch]) => {
      const n = ch === channel ? 0 : app.unread(ch);
      return h('button.dmbtn' + (ch === channel ? '.act' : ''), { onclick: () => select(ch) }, h('span.dmav', avatar(u, 22), h('span.dot' + (online.has(u) ? '.on' : ''))), h('span', app.name(u)), n ? h('span.badge', n) : null);
    }));
  };
  const select = (id, focus) => {
    comp?.destroy();
    channel = id; app._lastChannel = id; app.current.channel = id;
    const ctfId = id.startsWith('ctf:') ? id.slice(4) : null;
    const ctf = ctfId && app.store.state.ctfs.get(ctfId);
    const peer = id.startsWith('dm:') ? app.dmPeer(id) : null;
    if (peer) head.replaceChildren(h('h3.chtitle', { style: { margin: 0 } }, avatar(peer, 26), app.name(peer)),
      h('span.pill.blue', { title: 'Solo ustedes dos pueden leer esta conversación. Los demás ven que se escribieron, pero no qué.' }, icon('lock'), 'Cifrado de extremo a extremo'),
      h('span.grow'), h('button.sm', { onclick: () => app.addFlagDialog({}) }, icon('flag'), 'Registrar flag'));
    else head.replaceChildren(h('h3.chtitle', { style: { margin: 0 } }, icon('hash'), app.channelName(id).replace(/^# /, '')), ctf ? h('button.sm', { onclick: () => app.go('ctfs', { id: ctfId }) }, 'Ver CTF', icon('go')) : null,
      ctf?.end ? h('span.pill.clock', { 'data-clock': ctfId }) : null,
      h('span.grow'), h('button.sm', { onclick: () => app.addFlagDialog({ ctf: ctfId }) }, icon('flag'), 'Registrar flag'));
    list = messageList(app, id, { ctfId, onReply: (m) => comp.reply(m), focus });
    comp = composer(app, id, peer ? { placeholder: `Mensaje privado para ${app.name(peer)}…  (Enter envía, Shift+Enter salto de línea)` } : undefined);
    typing = typingLine(app, id);
    main.replaceChildren(head, list.el, typing.el, comp.el);
    list.render(true);
    app.markRead(id); drawChannels(); app.updateSide(); app.tickClocks?.();
    if (!focus) comp.focus();
  };
  return {
    el, channel,
    mount() { select(channel, params.focus); },
    update(kind) {
      if (kind === 'presence') return typing?.update();
      if (kind === 'peers') drawChannels();
      if (!channels().some(([id]) => id === channel)) return select('general');
      list.render(); if (!document.hidden) app.markRead(channel); drawChannels();
    },
    unmount() { comp?.destroy(); },
  };
}

// ---------- Notas de voz ----------
const MAX_REC = 5 * 60; // segundos
const fmtDur = (t) => { t = Math.max(0, Math.round(t)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
const saveBlob = (blob, name) => { const u = URL.createObjectURL(blob); h('a', { href: u, download: name }).click(); setTimeout(() => URL.revokeObjectURL(u), 5000); };

// Formato de grabación: Chrome y Firefox usan WebM/Opus; Safari, MP4/AAC.
function pickMime() {
  for (const t of ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']) if (MediaRecorder.isTypeSupported?.(t)) return t;
  return '';
}

async function recordVoice(app, ch, composerEl, restore) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast('Este navegador no puede grabar audio', 'err');
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch (e) { return toast(e.name === 'NotAllowedError' ? 'Necesito permiso para usar el micrófono' : 'No se pudo usar el micrófono: ' + e.message, 'err', 5000); }
  const mime = pickMime();
  let rec;
  try { rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 }); }
  catch { rec = new MediaRecorder(stream); }
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };

  // Medidor de nivel en vivo.
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  const an = ac.createAnalyser(); an.fftSize = 1024;
  ac.createMediaStreamSource(stream).connect(an);
  const buf = new Uint8Array(an.fftSize);
  const dpr = window.devicePixelRatio || 1;
  const meter = h('canvas.recmeter', { width: 160 * dpr, height: 28 * dpr });
  const levels = [];
  const timeEl = h('span.rectime', '0:00');
  const t0 = performance.now();
  let send = false, done = false;
  const finish = (ok) => { if (done) return; done = true; send = ok; if (rec.state !== 'inactive') rec.stop(); };
  const tick = () => {
    if (done) return;
    const secs = (performance.now() - t0) / 1000;
    timeEl.textContent = fmtDur(secs) + (secs > MAX_REC - 30 ? ` / ${fmtDur(MAX_REC)}` : '');
    an.getByteTimeDomainData(buf);
    let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128) / 128);
    levels.push(peak); if (levels.length > 40) levels.shift();
    const g = meter.getContext('2d'); const W = meter.width, H = meter.height; g.clearRect(0, 0, W, H);
    const bw = W / 40;
    levels.forEach((l, i) => { const bh = Math.max(2 * dpr, Math.min(1, l * 2.2) * H); g.fillStyle = '#e0313f'; g.globalAlpha = 0.35 + 0.65 * (i / levels.length); g.beginPath(); g.roundRect(i * bw + bw * 0.2, (H - bh) / 2, bw * 0.6, bh, bw * 0.3); g.fill(); });
    if (secs >= MAX_REC) { toast('Llegaste al máximo de 5 minutos: se envía la nota', 'info'); return finish(true); }
    requestAnimationFrame(tick);
  };
  const onKey = (e) => { if (e.key === 'Escape') finish(false); };
  document.addEventListener('keydown', onKey);

  rec.onstop = async () => {
    document.removeEventListener('keydown', onKey);
    stream.getTracks().forEach((t) => t.stop()); ac.close();
    restore();
    if (!send) return;
    const secs = (performance.now() - t0) / 1000;
    if (secs < 0.8 || !chunks.length) return toast('La grabación fue demasiado corta', 'err');
    const type = (rec.mimeType || mime || 'audio/webm').split(';')[0];
    const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
    const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
    const file = new File([new Blob(chunks, { type })], `nota-de-voz-${stamp}.${ext}`, { type });
    await shareFile(app, ch, file, '', { voice: true, dur: Math.round(secs * 10) / 10 });
  };

  composerEl.replaceChildren(h('div.recbar',
    h('button.icon', { title: 'Descartar (Esc)', onclick: () => finish(false) }, icon('trash')),
    h('span.recdot'), timeEl, meter, h('span.grow'), h('small.mut.rechint', 'Grabando…'),
    h('button.primary', { onclick: () => finish(true) }, 'Enviar', icon('go'))));
  rec.start(1000);
  requestAnimationFrame(tick);
}

// Reproductor con forma de onda. Solo suena uno a la vez.
let nowPlaying = null;
let decodeCtx = null;
function audioPlayer(blob, meta) {
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  audio.preload = 'metadata';
  const dpr = window.devicePixelRatio || 1;
  const BARS = 46;
  const wave = h('canvas.wave', { width: 200 * dpr, height: 34 * dpr, title: 'Clic para saltar a esa parte' });
  const timeEl = h('span.ptime', fmtDur(meta.dur || 0));
  const btn = h('button.playbtn', { title: 'Reproducir' }, icon('play'));
  let peaks = null;
  let dur = meta.dur || 0;
  const realDur = () => (Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : dur);

  const draw = () => {
    const g = wave.getContext('2d'); const W = wave.width, H = wave.height; g.clearRect(0, 0, W, H);
    const d = realDur(); const prog = d ? audio.currentTime / d : 0;
    const bw = W / BARS;
    for (let i = 0; i < BARS; i++) {
      const p = peaks ? peaks[i] : 0.15 + 0.1 * Math.sin(i * 1.7) ** 2;
      const bh = Math.max(3 * dpr, p * H);
      const played = (i + 0.5) / BARS <= prog;
      const grad = g.createLinearGradient(0, (H - bh) / 2, 0, (H + bh) / 2);
      if (played) { grad.addColorStop(0, '#5fd0ff'); grad.addColorStop(1, '#0a78c2'); }
      else { grad.addColorStop(0, 'rgba(30,110,165,.38)'); grad.addColorStop(1, 'rgba(30,110,165,.22)'); }
      g.fillStyle = grad; g.beginPath(); g.roundRect(i * bw + bw * 0.18, (H - bh) / 2, bw * 0.64, bh, bw * 0.32); g.fill();
    }
  };
  const showTime = () => { timeEl.textContent = audio.paused && !audio.currentTime ? fmtDur(realDur()) : `${fmtDur(audio.currentTime)} / ${fmtDur(realDur())}`; };

  // Forma de onda real (también da la duración exacta: las grabaciones WebM no la traen en sus metadatos).
  (async () => {
    try {
      decodeCtx ||= new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 2, 44100);
      const ab = await decodeCtx.decodeAudioData(await blob.arrayBuffer());
      dur = ab.duration;
      const data = ab.getChannelData(0); const step = Math.floor(data.length / BARS) || 1;
      const raw = [];
      for (let i = 0; i < BARS; i++) { let sum = 0; for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j++) sum += data[j] * data[j]; raw.push(Math.sqrt(sum / step)); }
      const max = Math.max(...raw, 1e-4);
      peaks = raw.map((v) => 0.12 + 0.88 * (v / max));
    } catch { /* formato no decodificable aquí: se queda la onda decorativa */ }
    draw(); showTime();
  })();

  const setIcon = () => { btn.replaceChildren(icon(audio.paused ? 'play' : 'pausef')); btn.title = audio.paused ? 'Reproducir' : 'Pausar'; btn.classList.toggle('on', !audio.paused); };
  btn.onclick = async () => {
    if (audio.paused) {
      if (nowPlaying && nowPlaying !== audio) nowPlaying.pause();
      nowPlaying = audio;
      try { await audio.play(); } catch (e) { toast('No se pudo reproducir este audio en este navegador', 'err'); }
    } else audio.pause();
  };
  wave.onclick = (e) => {
    const d = realDur(); if (!d) return;
    const r = wave.getBoundingClientRect();
    audio.currentTime = Math.min(d - 0.05, Math.max(0, ((e.clientX - r.left) / r.width) * d));
    draw(); showTime();
  };
  let raf = 0;
  const loop = () => { draw(); showTime(); if (!audio.paused) raf = requestAnimationFrame(loop); };
  audio.onplay = () => { setIcon(); cancelAnimationFrame(raf); loop(); };
  audio.onpause = () => { setIcon(); cancelAnimationFrame(raf); draw(); showTime(); };
  audio.ontimeupdate = () => { if (document.hidden) { draw(); showTime(); } }; // en segundo plano no corre requestAnimationFrame
  audio.onended = () => { audio.currentTime = 0; setIcon(); draw(); showTime(); };
  draw();
  return h('div.player', btn, wave, timeEl);
}
