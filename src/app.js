import { h, $, toast, modal, copy, confirmBox } from './ui.js';
import { icon } from './icons.js';
import { kvGet, kvSet, kvDel, wipeAll } from './db.js';
import { Store, dmChannel } from './store.js';
import { Net } from './net.js';
import * as D from './directory.js';
import { DEFAULT_FLAG_RE, findFlags } from './tools/common.js';
import { LOGO_FULL, EMBLEM_SM, PLAT_LOGO, PLAT_EMBLEM } from './logo.js';
import { chatView } from './views/chat.js';
import { ctfView } from './views/ctfs.js';
import { toolsView } from './views/tools.js';
import { teamView } from './views/team.js';
import { settingsView } from './views/settings.js';
import { openSearch } from './views/search.js';
import { normUser } from './directory.js';

// Colores de miembros adaptados a fondo claro (paleta del emblema).
const INK = { '#2ec4a0': '#0078a8', '#e0b040': '#b47800', '#e36a5c': '#e62737', '#6aa8ff': '#2a5db0', '#c38bff': '#7b3fa0', '#ff8fc8': '#c2185b', '#8fd16a': '#22915a', '#ffa45c': '#d35400', '#5ce1e6': '#00838f', '#d9d36a': '#7d6b12' };
const inkColor = (c) => INK[c] || c;

const VIEWS = { chat: chatView, ctfs: ctfView, tools: toolsView, team: teamView, settings: settingsView };

export const app = {
  dir: null, session: null, store: new Store(), net: null, settings: {},
  view: 'chat', params: {}, current: null, toolFile: null,
  lastRead: JSON.parse(localStorage.getItem('tl-lastread') || '{}'),

  get me() { return this.session?.username; },
  get isAdmin() { return this.session && this.dir && this.session.username === this.dir.admin; },
  member(u) { const m = this.dir?.members[u] || { name: u, color: '#888' }; return { ...m, color: inkColor(m.color) }; },
  name(u) { return this.member(u).name || u; },
  flagRe(ctfId) { const c = ctfId && this.store.state.ctfs.get(ctfId); return (c && c.format) || this.settings.flagRe || DEFAULT_FLAG_RE; },

  async boot() {
    this.settings = (await kvGet('settings')) || {};
    this.applyTheme();
    this.dir = (await kvGet('dir')) || null;
    if (this.dir && !(await D.usableDir(this.dir))) this.dir = null;
    if (/[#&](join|i)=/.test(location.hash)) {
      const link = location.hash;
      history.replaceState(null, '', location.pathname + location.search);
      try { await this.adoptInvite(await D.parseInvite(link)); }
      catch (e) { toast('Enlace de invitación inválido: ' + e.message, 'err', 6000); }
    }
    const saved = await kvGet('session');
    if (this.dir && saved) {
      try { return await this.start(await D.unlockWithKey(this.dir, saved.username, saved.wrapKey)); }
      catch { await kvDel('session'); }
    }
    const msg = sessionStorage.getItem('tl-msg'); sessionStorage.removeItem('tl-msg');
    this.renderLogin(msg || undefined);
  },

  renderLogin(msg) {
    document.title = 'Tlachialoni';
    const root = $('#app'); root.innerHTML = '';
    const user = h('input', { placeholder: 'Usuario', autocomplete: 'username', autocapitalize: 'off' });
    const pass = h('input', { type: 'password', placeholder: 'Contraseña', autocomplete: 'current-password' });
    const remember = h('input', { type: 'checkbox', checked: true });
    const status = h('div');
    const btn = h('button.primary', { type: 'submit' }, 'Entrar');
    const login = async (e) => {
      e.preventDefault(); status.innerHTML = ''; btn.disabled = true; btn.replaceChildren(h('span.spinner'), ' Descifrando…');
      try {
        const s = await D.unlock(this.dir, user.value, pass.value);
        if (remember.checked) await kvSet('session', { username: s.username, wrapKey: s.wrapKey });
        await this.start(s);
      } catch (err) { status.replaceChildren(h('div.err', err.message)); btn.disabled = false; btn.textContent = 'Entrar'; }
    };
    const logo = h('div.logo', wordmark('.big'), h('small.mut.byline', 'Hecha para el'), h('img', { src: LOGO_FULL, alt: 'Tlachialoyan CTF Team' }), h('div.tag', 'Aclara lo que se oculta.'), h('small.mut', this.dir ? `Espacio de trabajo · ${this.dir.teamName}` : 'Espacio de trabajo P2P del equipo'));
    let body;
    if (this.dir) {
      body = h('form.form', { onsubmit: login }, msg ? h('div.warn', msg) : null,
        h('label', h('span', 'Usuario'), user), h('label', h('span', 'Contraseña'), pass),
        h('label.row', remember, h('span', 'Recordarme en este dispositivo')), btn, status,
        h('small.mut', { style: { textAlign: 'center' } }, 'Las cuentas las crea el admin. No hay registro público.'),
        h('button.ghost.sm', { type: 'button', onclick: () => this.pasteInvite() }, 'Usar otro enlace de invitación'));
    } else {
      body = h('div.form',
        h('p.mut', 'Para entrar necesitas el enlace de invitación que te pasó el admin, más tu usuario y contraseña.'),
        h('button.primary', { onclick: () => this.pasteInvite() }, 'Pegar enlace de invitación'),
        h('hr', { style: { border: 0, borderTop: '1px solid var(--line)', width: '100%' } }),
        h('small.mut', '¿Eres el admin y aún no existe el equipo?'),
        h('button', { onclick: () => this.createTeamFlow() }, 'Crear el equipo (solo admin, una vez)'));
    }
    root.append(h('div.login', { style: { width: '100%' } }, h('div.card', logo, body)));
    user.focus();
  },

  async pasteInvite() {
    const ta = h('textarea', { rows: 5, placeholder: 'https://…#i=…  o solo el código' });
    const v = await modal('Enlace de invitación', h('div.form', h('p.mut', 'Pega el enlace que te mandó el admin.'), ta), [{ label: 'Cancelar', value: () => null }, { label: 'Usar', primary: true, value: () => ta.value }]);
    if (!v) return;
    try {
      if (await this.adoptInvite(await D.parseInvite(v))) toast('Equipo cargado: ' + this.dir.teamName, 'ok');
      else toast('Ya tenías esta versión del equipo', 'info');
      this.renderLogin();
    } catch (e) { toast('Invitación inválida: ' + e.message, 'err', 6000); }
  },

  // Decide qué hacer con una invitación (completa o personal) frente al directorio guardado.
  // Devuelve true si cambió el directorio.
  async adoptInvite(inv) {
    const cur = this.dir;
    if (cur && cur.teamId !== inv.teamId) {
      if (!(await confirmBox(`Este enlace es de otro equipo ("${inv.teamName}"). ¿Reemplazar el equipo guardado en este navegador?`, 'Reemplazar'))) return false;
      await wipeAll();
    } else if (cur && !inv.partial) {
      if (!(await D.verifyDir(inv, cur))) return false; // misma versión o más vieja
    } else if (cur && inv.partial && !cur.partial) {
      // Ya tengo el directorio completo: solo me sirve el enlace personal si trae algo más nuevo.
      const [u] = Object.entries(inv.members).find(([, m]) => m.wrapped);
      const mine = cur.members[u];
      if (mine && !mine.removed && inv.version <= cur.version) return false;
    }
    this.dir = inv; await kvSet('dir', inv);
    return true;
  },

  async createTeamFlow() {
    const v = await (await import('./ui.js')).formBox('Crear equipo', [
      { name: 'team', label: 'Nombre del equipo', value: 'Tlachialoyan CTF Team' },
      { name: 'user', label: 'Tu usuario (admin)', value: 'Dankbian' },
      { name: 'pass', label: 'Tu contraseña (mínimo 10 caracteres)', type: 'password', hint: 'Si la olvidas no hay forma de recuperarla: no hay servidor.' },
      { name: 'pass2', label: 'Repite la contraseña', type: 'password' },
    ], 'Crear');
    if (!v) return;
    if (v.pass.length < 10) return toast('La contraseña debe tener al menos 10 caracteres', 'err');
    if (v.pass !== v.pass2) return toast('Las contraseñas no coinciden', 'err');
    if (!D.validUser(v.user)) return toast('Usuario inválido', 'err');
    toast('Generando claves…');
    const { dir, session } = await D.createTeam({ teamName: v.team.trim() || 'Tlachialoyan CTF Team', adminUser: v.user, adminPass: v.pass });
    await wipeAll();
    this.dir = dir; await kvSet('dir', dir); await kvSet('session', { username: session.username, wrapKey: session.wrapKey });
    await this.start(session);
    this.go('team');
    toast('Equipo creado. Ahora crea las cuentas de tus compañeros.', 'ok', 6000);
  },

  async start(session) {
    this.session = session;
    D.fillStub(this.dir, session);
    await this.store.init(this.dir, session);
    this.net = new Net(this.store);
    this.net.onDir = (d) => this.receiveDir(d);
    this.net.addEventListener('peers', () => this.refresh('peers'));
    this.net.addEventListener('status', () => this.refresh('peers'));
    this.net.addEventListener('presence', () => this.refresh('presence'));
    this.store.addEventListener('change', () => { this.refresh('data'); this.checkTeamTurn(); });
    this.store.addEventListener('ops', (e) => this.notifyOps(e.detail));
    this.renderShell();
    this.go(this.view);
    this._turnSig = JSON.stringify(this.effectiveTurn());
    await this.net.start(session, this.dir, this.netSettings());
  },

  // ---- Red: el TURN propio de este dispositivo tiene prioridad sobre el del equipo.
  teamTurn() { return this.store.state.cfg.get('team')?.turn || null; },
  effectiveTurn() { return this.settings.turn?.urls ? this.settings.turn : this.teamTurn(); },
  netSettings() { return { ...this.settings, turn: this.effectiveTurn(), localMode: new URLSearchParams(location.search).has('local') }; },
  checkTeamTurn() {
    const sig = JSON.stringify(this.effectiveTurn());
    if (this._turnSig !== undefined && sig !== this._turnSig) { this._turnSig = sig; toast('Cambió la configuración TURN del equipo. Reconectando…'); this.restartNet(); }
    this._turnSig = sig;
  },

  // ---- Presencia: lo que comparto con los compañeros (vista, reto abierto, si escribo o edito).
  presence: {},
  setPresence(patch) {
    this.presence = { ...this.presence, ...patch };
    for (const k of Object.keys(this.presence)) if (this.presence[k] == null) delete this.presence[k];
    this.net?.setPresence(this.presence);
  },

  async logout(msg) {
    await this.net?.stop();
    await kvDel('session');
    location.hash = ''; sessionStorage.setItem('tl-msg', msg || '');
    location.reload();
  },

  // ---- Directorio
  async saveDir(dir) { this.dir = dir; await kvSet('dir', dir); this.store.setDir(dir); this.net?.recheckPeers(); },

  async receiveDir(dir) {
    if (!(await D.verifyDir(dir, this.dir))) return;
    const wasPartial = !!this.dir.partial;
    const prevEpoch = this.session.epoch;
    await this.saveDir(dir);
    this.net.broadcastDir(dir);
    const me = dir.members[this.me];
    if (!me || me.removed) return this.logout('Tu cuenta fue eliminada del equipo.');
    try {
      const s = await D.unlockWithKey(dir, this.me, this.session.wrapKey);
      this.session = s;
      if (s.epoch !== prevEpoch) { toast('El admin rotó la clave del equipo. Reconectando…'); setTimeout(() => this.restartNet(), 1500); }
    } catch { return this.logout('El admin cambió tu contraseña. Entra con la nueva.'); }
    if (wasPartial) toast('Directorio del equipo recibido. Ya ves a todos tus compañeros.', 'ok', 5000);
    this.refresh('data');
  },

  // Aplica un cambio hecho por el admin en este dispositivo.
  async applyAdminDir(dir, epochChanged) {
    await this.saveDir(dir);
    this.net.broadcastDir(dir);
    if (epochChanged) setTimeout(() => this.restartNet(), 2500);
    const saved = await kvGet('session');
    if (saved) await kvSet('session', { username: this.me, wrapKey: this.session.wrapKey });
    this.refresh('data');
  },

  async restartNet() {
    await this.net.start(this.session, this.dir, this.netSettings());
  },

  async saveSettings(s) { this.settings = { ...this.settings, ...s }; await kvSet('settings', this.settings); this.applyTheme(); },

  // Tema: 'auto' sigue al sistema; 'day' y 'night' lo fijan.
  applyTheme() {
    const mode = this.settings.theme || 'auto';
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const set = () => {
      const night = mode === 'night' || (mode === 'auto' && mq.matches);
      document.documentElement.dataset.theme = night ? 'night' : 'day';
      document.querySelector('meta[name=theme-color]')?.setAttribute('content', night ? '#0b1d36' : '#5cc0ef');
    };
    if (!this._mq) { this._mq = true; mq.addEventListener('change', () => this.applyTheme()); }
    set();
  },

  // ---- Notificaciones
  notifyOps({ ops, local }) {
    if (local) return;
    const now = Date.now();
    for (const op of ops) {
      if (now - op.t > 10 * 60 * 1000) continue; // solo cosas recientes (no al sincronizar historial)
      if (op.k === 'flag.add') {
        const c = this.store.state.ctfs.get(op.d.ctf); const ch = op.d.chal && this.store.state.chals.get(op.d.chal);
        const txt = `${this.name(op.a)} encontró una flag${ch ? ` en "${ch.name}"` : ''}${c ? ` (${c.name})` : ''}`;
        toast(txt, 'flag', 6000); this.desktopNotify(txt, op.d.flag);
      }
      if (op.k === 'help' && op.d.on && op.a !== this.me) {
        const ch = this.store.state.chals.get(op.d.chal);
        const txt = `${this.name(op.a)} pide ayuda en "${ch?.name || 'un reto'}"`;
        toast([txt, op.d.note ? ': ' + op.d.note : '', ' ', h('button.sm', { onclick: () => ch && this.go('ctfs', { id: ch.ctf, chal: ch.id }) }, 'Ver reto')], 'err', 9000);
        this.desktopNotify(txt, op.d.note || 'Abre el reto para ver en qué se atoró');
      }
      if (op.k === 'dm' && op.d?.to === this.me && op.a !== this.me) {
        const ch = dmChannel(op.a, op.d.to);
        if (this.view === 'chat' && this.current?.channel === ch && !document.hidden) continue;
        const p = this.store.dmPlain.get(op.id);
        const body = p?.text || (p?.file?.voice ? 'Nota de voz' : p?.file ? 'Archivo adjunto' : 'Mensaje cifrado');
        toast([h('b', this.name(op.a)), ' te escribió en privado: ', h('i', String(body).slice(0, 80)), ' ', h('button.sm', { onclick: () => this.openChannel(ch, op.id) }, 'Ver')], 'info', 8000);
        this.desktopNotify(`${this.name(op.a)} · mensaje directo`, body);
        continue;
      }
      if (op.k === 'msg' && op.a !== this.me && this.mentionsMe(op.d.text)) {
        const where = this.channelName(op.d.ch);
        toast([`${this.name(op.a)} te mencionó en ${where}: `, h('i', String(op.d.text).slice(0, 80)), ' ', h('button.sm', { onclick: () => this.openChannel(op.d.ch, op.id) }, 'Ver')], 'info', 8000);
        this.desktopNotify(`${this.name(op.a)} te mencionó — ${where}`, op.d.text);
      } else if (op.k === 'msg' && !(this.view === 'chat' && this.current?.channel === op.d.ch && !document.hidden)) {
        if (document.hidden) this.desktopNotify(`${this.name(op.a)} — ${this.channelName(op.d.ch)}`, op.d.text || (op.d.file?.voice ? 'Nota de voz' : 'Archivo adjunto'));
      }
    }
  },
  desktopNotify(title, body, always = false) {
    if (!this.settings.notify || !('Notification' in window) || Notification.permission !== 'granted' || (!document.hidden && !always)) return;
    try { new Notification(title, { body: String(body).slice(0, 140), tag: 'tl' }); } catch {}
  },
  // ---- Mensajes directos
  dmChannel(u) { return dmChannel(this.me, u); },
  dmPeer(ch) { const [a, b] = ch.slice(3).split('|'); return a === this.me ? b : a; },
  sendDm(ch, payload) { return this.store.sendDm(this.dmPeer(ch), payload); },

  channelName(ch) {
    if (ch === 'general') return '# general';
    if (ch.startsWith('dm:')) return 'Mensaje directo · ' + this.name(this.dmPeer(ch));
    if (ch.startsWith('ctf:')) return '# ' + (this.store.state.ctfs.get(ch.slice(4))?.name || 'ctf');
    if (ch.startsWith('chal:')) return 'Reto · ' + (this.store.state.chals.get(ch.slice(5))?.name || 'reto');
    return ch;
  },
  markRead(ch) { this.lastRead[ch] = Date.now(); localStorage.setItem('tl-lastread', JSON.stringify(this.lastRead)); },
  unread(ch) { const l = this.store.state.messages.get(ch) || []; const t = this.lastRead[ch] || 0; let n = 0; for (let i = l.length - 1; i >= 0 && l[i].t > t; i--) if (l[i].a !== this.me && !l[i].deleted) n++; return n; },
  // ¿El texto me menciona? (@miusuario, @minombre, @todos o @equipo)
  mentionsMe(text) {
    if (!text || !text.includes('@')) return false;
    for (const [, n] of text.matchAll(/@([A-Za-z0-9_.-]{2,24})/g)) { const u = normUser(n.replace(/[.]+$/, '')); if (u === this.me || u === 'todos' || u === 'equipo') return true; }
    return false;
  },
  unreadMentions(ch) { const l = this.store.state.messages.get(ch) || []; const t = this.lastRead[ch] || 0; let n = 0; for (let i = l.length - 1; i >= 0 && l[i].t > t; i--) if (l[i].a !== this.me && !l[i].deleted && this.mentionsMe(l[i].text)) n++; return n; },
  // Abre el lugar de un mensaje (canal o hilo de reto) y lo resalta.
  openChannel(ch, msgId) {
    if (ch.startsWith('chal:')) { const c = this.store.state.chals.get(ch.slice(5)); if (c) this.go('ctfs', { id: c.ctf, chal: c.id }); return; }
    this.go('chat', { channel: ch, focus: msgId });
  },
  totalUnread() { let n = 0; for (const ch of this.store.state.messages.keys()) if (!ch.startsWith('chal:')) n += this.unread(ch); return n; },

  // ---- Shell
  renderShell() {
    const root = $('#app'); root.innerHTML = '';
    const nav = [['chat', 'chat', 'Chat'], ['ctfs', 'flag', 'CTFs'], ['tools', 'tools', 'Herramientas'], ['team', 'team', 'Equipo'], ['settings', 'settings', 'Ajustes']];
    this.navEl = h('nav.nav', nav.map(([id, ic, l]) => h('button', { 'data-v': id, onclick: () => this.go(id) }, h('span.orb.orb-' + id, icon(ic)), h('span.l', l), h('span.badge', { style: { display: 'none' } }))));
    this.membersEl = h('div.members');
    this.netEl = h('div.netbox', { onclick: () => this.go('settings', { tab: 'red' }), title: 'Ver estado de la red' });
    this.clockEl = h('div.countdown');
    this.mainEl = h('main.main');
    const searchBtn = h('button.searchbtn', { onclick: () => openSearch(this), title: 'Buscar en todo (Ctrl+K)' }, icon('search'), h('span.l', 'Buscar…'), h('kbd.l', 'Ctrl K'));
    root.append(h('aside.side',
      h('div.brand', wordmark('')),
      h('div.searchrow', searchBtn), this.navEl, this.clockEl, this.membersEl, this.netEl,
      h('div.teamfoot', { title: 'Tlachialoyan CTF Team' }, h('img.full', { src: LOGO_FULL, alt: 'Tlachialoyan CTF Team' }), h('img.mini', { src: EMBLEM_SM, alt: 'Tlachialoyan' }))), this.mainEl);
    if (!this._keys) {
      this._keys = true;
      document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && this.session) { e.preventDefault(); openSearch(this); } });
      setInterval(() => this.tickClocks(), 1000);
    }
    this.updateSide();
    this.tickClocks();
  },

  // ---- Cuenta regresiva de los CTFs y avisos de cierre
  ctfTimes(c) { return { s: c.start ? new Date(c.start).getTime() : null, e: c.end ? new Date(c.end).getTime() : null }; },
  tickClocks() {
    if (!this.clockEl) return;
    const now = Date.now();
    const ctfs = [...this.store.state.ctfs.values()].filter((c) => !c.deleted);
    // Etiquetas de cuenta regresiva repartidas por la interfaz (data-clock = id del CTF).
    for (const el of document.querySelectorAll('[data-clock]')) {
      const c = this.store.state.ctfs.get(el.dataset.clock); if (!c) continue;
      const { s, e } = this.ctfTimes(c);
      const txt = s && now < s ? 'Empieza en ' + fmtLeft(s - now) : e && now < e ? 'Quedan ' + fmtLeft(e - now) : e ? 'Terminó' : '';
      el.textContent = txt;
      el.classList.toggle('urgent', !!(e && now < e && e - now < 3600e3 && !(s && now < s)));
      el.style.display = txt ? '' : 'none';
    }
    // Avisos: al empezar, a 1 hora y a 15 minutos del cierre (una sola vez cada uno).
    const alertKey = 'tl-alerts:' + this.me; // por usuario: varios perfiles pueden compartir navegador
    const fired = JSON.parse(localStorage.getItem(alertKey) || '{}');
    let changed = false;
    for (const c of ctfs) {
      const { s, e } = this.ctfTimes(c);
      const alerts = [[s, 'start', `¡Empezó ${c.name}!`, 'Mucha suerte al equipo.'], [e && e - 3600e3, 'h1', `Queda 1 hora de ${c.name}`, 'Registren las flags que tengan pendientes.'], [e && e - 900e3, 'm15', `Quedan 15 minutos de ${c.name}`, 'Último empujón: suban lo que tengan.'], [e, 'end', `Terminó ${c.name}`, 'Buen trabajo. El resumen y el writeup ya están en la pestaña Resumen.']];
      for (const [t, k, title, body] of alerts) {
        const key = c.id + ':' + k + ':' + t;
        if (!t || fired[key] || now < t || now - t > 90e3) continue;
        fired[key] = 1; changed = true;
        toast([h('b', title), ' ', body, ' ', h('button.sm', { onclick: () => this.go('ctfs', { id: c.id }) }, 'Abrir')], k === 'start' || k === 'end' ? 'ok' : 'err', 12000);
        this.desktopNotify(title, body, true);
      }
    }
    if (changed) localStorage.setItem(alertKey, JSON.stringify(fired));
    // Recuadro en la barra lateral: el CTF en curso que termina antes, o el próximo en empezar (7 días).
    const running = ctfs.map((c) => ({ c, ...this.ctfTimes(c) })).filter((x) => x.e && x.e > now && (!x.s || x.s <= now)).sort((a, b) => a.e - b.e)[0];
    const next = ctfs.map((c) => ({ c, ...this.ctfTimes(c) })).filter((x) => x.s && x.s > now && x.s - now < 7 * 86400e3).sort((a, b) => a.s - b.s)[0];
    const x = running || next;
    if (!x) { if (this.clockEl.firstChild) this.clockEl.replaceChildren(); this.clockEl.style.display = 'none'; return; }
    this.clockEl.style.display = '';
    const left = running ? x.e - now : x.s - now;
    const pct = running && x.s ? Math.min(100, ((now - x.s) / (x.e - x.s)) * 100) : 0;
    const key = x.c.id + (running ? 'r' : 'n');
    if (this.clockEl.dataset.k !== key) {
      this.clockEl.dataset.k = key;
      this.clockEl.onclick = () => this.go('ctfs', { id: x.c.id });
      this.clockEl.title = running ? 'Tiempo restante del CTF en curso' : 'Próximo CTF';
      this.clockEl.replaceChildren(h('div.cdtop', icon('clock'), h('span.cdname'), h('span.cdlbl')), h('div.cdtime'), h('div.cdbar', h('div.cdfill')));
    }
    this.clockEl.classList.toggle('urgent', !!running && left < 3600e3);
    this.clockEl.querySelector('.cdname').textContent = x.c.name;
    this.clockEl.querySelector('.cdlbl').textContent = running ? 'termina en' : 'empieza en';
    this.clockEl.querySelector('.cdtime').textContent = fmtClock(left);
    this.clockEl.querySelector('.cdbar').style.display = running && x.s ? '' : 'none';
    this.clockEl.querySelector('.cdfill').style.width = pct + '%';
  },

  go(view, params = {}) {
    this.current?.unmount?.();
    this.view = view; this.params = params;
    for (const b of this.navEl.children) b.classList.toggle('act', b.dataset.v === view);
    this.mainEl.innerHTML = '';
    this.setPresence({ view, chal: null, edit: null, typing: null }); // antes de montar: la vista puede fijar su reto
    this.current = VIEWS[view](this, params);
    this.mainEl.append(this.current.el);
    this.current.mount?.();
    this.tickClocks?.();
  },

  // Agrupa los avisos de cambio: 'data' (datos) > 'peers' (conexiones) > 'presence' (solo presencia).
  refresh(kind) {
    (this._rk ||= new Set()).add(kind);
    clearTimeout(this._rt);
    this._rt = setTimeout(() => {
      const ks = this._rk; this._rk = null;
      const k = ks.has('data') ? 'data' : ks.has('peers') ? 'peers' : 'presence';
      this.updateSide(); this.current?.update?.(k);
    }, 30);
  },

  updateSide() {
    if (!this.membersEl) return;
    const online = this.net?.onlineUsers() || new Set();
    const st = this.store.state;
    const workingOn = {};
    for (const c of st.chals.values()) if (!c.deleted) for (const u of Object.keys(c.working || {})) workingOn[u] = c;
    const viewing = {};
    for (const p of this.net?.peers.values() || []) { const c = p.presence?.chal && st.chals.get(p.presence.chal); if (c && p.presence.view === 'ctfs') viewing[p.user] = c; }
    const members = Object.entries(this.dir.members).filter(([, m]) => !m.removed)
      .sort(([a], [b]) => (a === this.me ? -1 : b === this.me ? 1 : (online.has(b) - online.has(a)) || a.localeCompare(b)));
    this.membersEl.replaceChildren(h('h4', `Equipo · ${online.size + 1}/${members.length} en línea`),
      this.dir.partial ? h('small.mut.pendingdir', 'Faltan los demás miembros: llegan en cuanto se conecte cualquier compañero.') : null, ...members.map(([u, m]) => {
      const on = u === this.me || online.has(u);
      const w = workingOn[u], v = viewing[u];
      const helpC = [...st.chals.values()].find((c) => !c.deleted && c.status !== 'solved' && c.help?.[u]);
      const dmUnread = u === this.me ? 0 : this.unread(dmChannel(this.me, u));
      return h('div.member' + (u === this.me ? '' : '.dmable'), u === this.me ? {} : { title: 'Enviar mensaje directo', onclick: (e) => { if (!e.target.closest('.helpme')) this.go('chat', { channel: dmChannel(this.me, u) }); } },
        h('span.dot' + (on ? '.on' : '')), dmUnread ? h('span.badge.dmbadge', dmUnread) : null, h('div', h('span', { style: { color: m.color } }, m.name), m.role === 'admin' ? h('span.star', { title: 'Admin' }, icon('star')) : null, u === this.me ? h('span.mut', ' (tú)') : null,
        helpC ? h('small.working.helpme', { title: 'Pide ayuda', onclick: () => this.go('ctfs', { id: helpC.ctf, chal: helpC.id }) }, icon('warning'), ' ayuda en ', helpC.name)
          : v ? h('small.mut.working', { title: 'Está viendo este reto' }, icon('eye'), ' ', v.name) : w ? h('small.mut.working', { title: 'Trabajando en' }, icon('puzzle'), ' ', w.name) : null));
    }));
    const peers = this.net?.peers.size || 0;
    const st2 = this.net?.status || 'offline';
    const lvl = peers ? '.on' : st2 === 'sin relays' || st2 === 'offline' ? '.bad' : '.wait';
    this.netEl.replaceChildren(h('span.dot' + lvl), icon('globe'), h('span', peers ? `P2P: ${peers} conexión${peers > 1 ? 'es' : ''}` : st2 === 'esperando' ? 'P2P: esperando al equipo…' : `P2P: ${st2}`));
    const unread = this.totalUnread();
    const badge = this.navEl.querySelector('[data-v=chat] .badge');
    badge.style.display = unread ? '' : 'none'; badge.textContent = unread;
    document.title = (unread ? `(${unread}) ` : '') + `Tlachialoni · ${this.dir.teamName}`;
  },

  // ---- Acciones comunes
  async addFlagDialog({ ctf, chal, flag = '' } = {}) {
    const st = this.store.state;
    const ctfs = [...st.ctfs.values()].filter((c) => !c.deleted).sort((a, b) => (b.start || '').localeCompare(a.start || ''));
    if (!ctfs.length) { toast('Primero registra un CTF en la sección CTFs', 'err'); return; }
    const ctfSel = h('select', ctfs.map((c) => h('option', { value: c.id, selected: c.id === ctf }, c.name)));
    const chalSel = h('select');
    const fillChals = () => {
      const list = [...st.chals.values()].filter((c) => c.ctf === ctfSel.value && !c.deleted).sort((a, b) => a.name.localeCompare(b.name));
      chalSel.replaceChildren(h('option', { value: '' }, '— sin reto específico —'), ...list.map((c) => h('option', { value: c.id, selected: c.id === chal }, `[${c.category}] ${c.name}`)));
    };
    ctfSel.onchange = fillChals; fillChals();
    const flagIn = h('input.mono', { value: flag, placeholder: 'flag{...}' });
    const note = h('input', { placeholder: 'Cómo se obtuvo (opcional)' });
    const solved = h('input', { type: 'checkbox', checked: true });
    const r = await modal('Registrar flag', h('div.form', h('label', h('span', 'CTF'), ctfSel), h('label', h('span', 'Reto'), chalSel), h('label', h('span', 'Flag'), flagIn), h('label', h('span', 'Nota'), note), h('label.row', solved, h('span', 'Marcar el reto como resuelto'))),
      [{ label: 'Cancelar', value: () => null }, { label: 'Registrar', primary: true, value: () => (flagIn.value.trim() ? true : (toast('Escribe la flag', 'err'), undefined)) }]);
    if (!r) return;
    await this.store.create('flag.add', { id: 'f' + crypto.randomUUID().slice(0, 12), ctf: ctfSel.value, chal: chalSel.value || null, flag: flagIn.value.trim(), note: note.value.trim() });
    if (chalSel.value && solved.checked) {
      await this.store.create('chal.set', { id: chalSel.value, f: { status: 'solved', solvedBy: this.me, solvedAt: Date.now() } });
      const c = st.chals.get(chalSel.value);
      if (c?.working?.[this.me]) await this.store.create('work', { chal: c.id, on: false });
      if (c?.help?.[this.me]) await this.store.create('help', { chal: c.id, on: false });
    }
    toast('Flag registrada', 'flag');
  },

  flagsIn(text, ctfId) { return findFlags(text, this.flagRe(ctfId)); },

  openInTools(file) { this.toolFile = file; this.go('tools', { tab: 'resumen' }); },
};

// Tiempo restante: "2 d 05:12:03", "05:12:03" o "12:03".
const pad = (n) => String(n).padStart(2, '0');
function fmtClock(ms) { const t = Math.max(0, Math.floor(ms / 1000)); const d = Math.floor(t / 86400), hh = Math.floor((t % 86400) / 3600), mm = Math.floor((t % 3600) / 60), ss = t % 60; return (d ? d + ' d ' : '') + (d || hh ? pad(hh) + ':' : '') + pad(mm) + ':' + pad(ss); }
function fmtLeft(ms) { const t = Math.max(0, Math.floor(ms / 1000)); const d = Math.floor(t / 86400), hh = Math.floor((t % 86400) / 3600), mm = Math.floor((t % 3600) / 60); return d ? `${d} d ${hh} h` : hh ? `${hh} h ${mm} min` : mm ? `${mm} min` : `${t} s`; }

// Nombre de la plataforma con su marca (el equipo conserva su propio logo).
const wordmark = (cls) => h('div.wordmark' + cls, { title: 'Tlachialoni' },
  h('img.wm-full', { src: PLAT_LOGO, alt: 'Tlachialoni · Plataforma CTF' }), h('img.wm-mini', { src: PLAT_EMBLEM, alt: 'Tlachialoni' }));

// Avatar con inicial y color del miembro.
export const avatar = (u, size = 32) => { const m = app.member(u); return h('div.av', { style: { background: m.color, width: size + 'px', height: size + 'px', fontSize: size * 0.44 + 'px' } }, (m.name || u)[0].toUpperCase()); };
export { copy };
