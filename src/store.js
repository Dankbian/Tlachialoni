// Registro de operaciones firmado y replicado (CRDT simple: append-only + LWW por campo).
import { signObj, verifyObj, randomId } from './crypto.js';
import { opsAll, opsPut, kvGet, kvSet } from './db.js';

export class Store extends EventTarget {
  constructor() {
    super();
    this.ops = new Map();       // id -> op
    this.seqs = new Map();      // stream -> Set(seq)
    this.vvCache = new Map();   // stream -> contiguous max seq
    this.state = emptyState();
    this.ydocs = new Map();     // notas en tiempo real: doc -> [{ id, u }] (actualizaciones de Yjs)
    this.dir = null; this.session = null; this.stream = null; this.mySeq = 0;
    this._rebuildTimer = null;
    this.onLocalOp = null;      // hook para la red
  }

  async init(dir, session) {
    this.dir = dir; this.session = session;
    let dev = await kvGet('deviceId');
    if (!dev) { dev = randomId(6); await kvSet('deviceId', dev); }
    this.stream = `${session.username}/${dev}`;
    for (const op of await opsAll()) this._index(op);
    this.mySeq = this.vvCache.get(this.stream) || 0;
    for (const s of this.seqs.get(this.stream) || []) this.mySeq = Math.max(this.mySeq, s);
    this.rebuild();
  }

  setDir(dir) { this.dir = dir; this.scheduleRebuild(); }

  _index(op) {
    if (this.ops.has(op.id)) return false;
    this.ops.set(op.id, op);
    let set = this.seqs.get(op.st);
    if (!set) this.seqs.set(op.st, (set = new Set()));
    set.add(op.s);
    if (op.k === 'note.y' && typeof op.d?.doc === 'string' && typeof op.d?.u === 'string') {
      let l = this.ydocs.get(op.d.doc);
      if (!l) this.ydocs.set(op.d.doc, (l = []));
      l.push({ id: op.id, u: op.d.u, a: op.a, t: op.t });
    }
    let v = this.vvCache.get(op.st) || 0;
    while (set.has(v + 1)) v++;
    this.vvCache.set(op.st, v);
    return true;
  }

  vv() { return Object.fromEntries(this.vvCache); }

  // Ops que el otro par no tiene según su vector de versiones.
  missingFor(peerVV) {
    const out = [];
    for (const op of this.ops.values()) if (op.s > (peerVV[op.st] || 0)) out.push(op);
    return out.sort((a, b) => a.t - b.t);
  }

  async verify(op) {
    if (!op || typeof op !== 'object' || typeof op.st !== 'string' || !Number.isInteger(op.s) || op.s < 1) return false;
    if (op.id !== `${op.st}:${op.s}` || op.st.split('/')[0] !== op.a) return false;
    const m = this.dir?.members[op.a];
    if (!m) return false;
    if (m.removed && op.t > m.removedAt) return false;
    return verifyObj(m.pub, { st: op.st, s: op.s, a: op.a, t: op.t, k: op.k, d: op.d }, op.sig);
  }

  async receive(ops) {
    const fresh = [];
    for (const op of ops) {
      if (this.ops.has(op?.id)) continue;
      if (!(await this.verify(op))) { console.warn('op rechazada', op?.id); continue; }
      if (this._index(op)) fresh.push(op);
    }
    if (fresh.length) {
      await opsPut(fresh);
      this._notifyY(fresh);
      // Las actualizaciones de notas no cambian el resto del estado: no hace falta reconstruir.
      if (fresh.some((o) => o.k !== 'note.y')) this.scheduleRebuild();
      this.dispatchEvent(new CustomEvent('ops', { detail: { ops: fresh, local: false } }));
    }
    return fresh;
  }

  async create(k, d) {
    const s = ++this.mySeq;
    const body = { st: this.stream, s, a: this.session.username, t: Date.now(), k, d };
    const op = { id: `${this.stream}:${s}`, ...body, sig: await signObj(this.session.sk, body) };
    this._index(op);
    await opsPut([op]);
    this._notifyY([op]);
    if (k !== 'note.y') this.rebuild();
    this.dispatchEvent(new CustomEvent('ops', { detail: { ops: [op], local: true } }));
    this.onLocalOp?.(op);
    return op;
  }

  _notifyY(ops) {
    const docs = new Set(ops.filter((o) => o.k === 'note.y').map((o) => o.d.doc));
    if (docs.size) this.dispatchEvent(new CustomEvent('y', { detail: docs }));
  }

  scheduleRebuild() {
    clearTimeout(this._rebuildTimer);
    this._rebuildTimer = setTimeout(() => this.rebuild(), 40);
  }

  rebuild() {
    clearTimeout(this._rebuildTimer);
    const sorted = [...this.ops.values()].sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
    const st = emptyState();
    for (const op of sorted) applyOp(st, op, this.dir);
    for (const list of st.messages.values()) list.sort((a, b) => a.t - b.t);
    this.state = st;
    this.dispatchEvent(new Event('change'));
  }

  exportOps() { return [...this.ops.values()]; }
}

export const REACTIONS = ['ok', 'like', 'idea', 'eye', 'star', 'question'];

function emptyState() {
  return { messages: new Map(), ctfs: new Map(), chals: new Map(), flags: new Map(), files: new Map(), tried: new Map(), reacts: new Map(), cfg: new Map(), _ts: new Map() };
}

// LWW por campo
function lww(st, coll, id, fields, op, base) {
  let obj = coll.get(id);
  if (!obj) { obj = { id, createdBy: op.a, createdAt: op.t, ...base }; coll.set(id, obj); }
  for (const [f, v] of Object.entries(fields || {})) {
    if (f === 'id' || f.startsWith('_')) continue;
    const key = id + '|' + f;
    const prev = st._ts.get(key);
    if (!prev || prev < op.t + '|' + op.id) {
      obj[f] = v;
      st._ts.set(key, op.t + '|' + op.id);
    }
  }
  obj.updatedAt = Math.max(obj.updatedAt || 0, op.t);
  obj.updatedBy = op.a;
  return obj;
}

function applyOp(st, op, dir) {
  const d = op.d || {};
  switch (op.k) {
    case 'msg': {
      if (!d.ch || (typeof d.text !== 'string' && !d.file)) return;
      let list = st.messages.get(d.ch);
      if (!list) st.messages.set(d.ch, (list = []));
      list.push({ id: op.id, a: op.a, t: op.t, text: String(d.text || '').slice(0, 20000), file: d.file || null, reply: d.reply || null });
      if (d.file) st.files.set(d.file.hash, { ...d.file, by: op.a, t: op.t, ch: d.ch });
      return;
    }
    case 'msg.del': {
      for (const list of st.messages.values()) {
        const m = list.find((x) => x.id === d.id);
        if (m && m.a === op.a) { m.deleted = true; m.text = ''; m.file = null; }
      }
      return;
    }
    case 'ctf.set': lww(st, st.ctfs, d.id, d.f, op, { name: '', url: '', start: '', end: '', format: '', notes: '', deleted: false }); return;
    case 'chal.set': {
      const c = lww(st, st.chals, d.id, d.f, op, { ctf: d.f?.ctf, name: '', category: 'misc', points: 0, status: 'todo', desc: '', notes: '', deleted: false, working: {}, help: {} });
      if (!c.working) c.working = {};
      if (!c.help) c.help = {};
      return;
    }
    // Pedir ayuda en un reto (cada quien prende o apaga la suya).
    case 'help': {
      const c = st.chals.get(d.chal);
      if (!c) return;
      if (!c.help) c.help = {};
      if (d.on) c.help[op.a] = { t: op.t, note: String(d.note || '').slice(0, 500) }; else delete c.help[op.a];
      return;
    }
    // "Ya se probó": intentos por reto, con su resultado.
    case 'tried.set': {
      if (!d.id) return;
      const prev = st.tried.get(d.id);
      if (prev && prev.createdBy !== op.a && d.f?.deleted) return; // solo su autor lo borra
      lww(st, st.tried, d.id, d.f, op, { chal: d.f?.chal, text: '', res: 'no', deleted: false });
      return;
    }
    // Reacciones a mensajes: msgId -> clave -> { usuario: t }
    case 'react': {
      if (!d.msg || !REACTIONS.includes(d.k)) return;
      let r = st.reacts.get(d.msg);
      if (!r) st.reacts.set(d.msg, (r = {}));
      const users = (r[d.k] ||= {});
      if (d.on) users[op.a] = op.t; else delete users[op.a];
      return;
    }
    // Configuración compartida del equipo (p. ej. el servidor TURN).
    // Solo el admin la cambia (el directorio firmado dice quién es).
    case 'cfg.set': if (dir?.members?.[op.a]?.role === 'admin') lww(st, st.cfg, 'team', d.f, op, {}); return;
    case 'work': {
      const c = st.chals.get(d.chal);
      if (!c) return;
      if (!c.working) c.working = {};
      if (d.on) c.working[op.a] = op.t; else delete c.working[op.a];
      return;
    }
    case 'flag.add': {
      if (!d.id || !d.flag) return;
      st.flags.set(d.id, { id: d.id, ctf: d.ctf, chal: d.chal || null, flag: String(d.flag).slice(0, 2000), note: d.note || '', a: op.a, t: op.t, deleted: false });
      return;
    }
    case 'flag.del': { const f = st.flags.get(d.id); if (f) f.deleted = true; return; }
    default:
  }
}
