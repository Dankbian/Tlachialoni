// Red P2P: WebRTC vía Trystero (señalización por relays públicos de Nostr, sin servidor propio).
import { joinRoom, importUserIdentity, getRelaySockets } from 'trystero';
import { randomId, sha256Hex } from './crypto.js';
import { fileGet, filePut } from './db.js';

const APP_ID = 'tlachialoyan-ctf-v1'; // id interno: no cambiar o se rompe la conexión con versiones anteriores
const MAX_FILE = 64 * 1024 * 1024;

export class Net extends EventTarget {
  constructor(store) {
    super();
    this.store = store;
    this.room = null;
    this.peers = new Map(); // peerId -> { user, since, presence }
    this.pending = new Map(); // peerId -> userId: pares en la sala que aún no están en mi directorio
    this.status = 'offline';
    this.onDir = null;      // async (dir) => void
    this.lastError = '';
  }

  members() { return this.store.dir.members; }
  userForUid(uid) {
    for (const [u, m] of Object.entries(this.members())) if (m.uid === uid && !m.removed) return u;
    return null;
  }
  onlineUsers() { const s = new Set(); for (const p of this.peers.values()) s.add(p.user); return s; }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  async start(session, dir, settings = {}) {
    await this.stop();
    const roomId = `${dir.teamId}-e${session.epoch}`;
    if (settings.localMode) {
      // Con un directorio provisional no conozco mi uid: sale de mi clave de firma.
      this.room = new LocalRoom(roomId, dir.members[session.username].uid || (await importUserIdentity(session.sk)).userId);
    } else {
      const identity = await importUserIdentity(session.sk);
      const cfg = { appId: APP_ID, password: session.teamKey, identity, maxReceiveBytes: MAX_FILE + 1024 * 1024 };
      if (settings.turn?.urls) cfg.turnConfig = [{ urls: settings.turn.urls.split(',').map((s) => s.trim()).filter(Boolean), username: settings.turn.username || undefined, credential: settings.turn.credential || undefined }];
      if (settings.relays) cfg.relayConfig = { urls: settings.relays.split(/[\s,]+/).filter(Boolean) };
      this.room = joinRoom(cfg, roomId);
    }
    const room = this.room;
    this.setStatus('conectando');

    const hello = room.makeAction('hello');
    const opsA = room.makeAction('ops');
    const dirA = room.makeAction('dir');
    const pres = room.makeAction('pres');
    const fileA = room.makeAction('file', { kind: 'request' });
    this.a = { hello, ops: opsA, dir: dirA, pres, file: fileA };

    const trusted = (ctx) => {
      const p = this.peers.get(ctx.peerId);
      return p && p.user && this.userForUid(ctx.userId) === p.user ? p : null;
    };

    this._admit = (peerId, user) => {
      this.pending.delete(peerId);
      this.peers.set(peerId, { user, since: Date.now(), presence: {} });
      this.setStatus('conectado');
      this.sendHello(peerId);
      if (this.myPresence) pres.send(this.myPresence, { target: peerId }).catch(() => {});
      this.emit('peers');
    };
    room.onPeerJoin(({ peerId, userId }) => {
      if (this.room !== room) return;
      const user = this.userForUid(userId);
      if (user) return this._admit(peerId, user);
      // Desconocido para mí. Como la sala exige la clave del equipo, puede ser un compañero que
      // no está en mi directorio (por ejemplo, porque entré con un enlace personal). Solo le
      // acepto el directorio firmado; si lo necesito, se lo pido.
      this.pending.set(peerId, userId);
      this.askDir(peerId);
    });
    room.onPeerLeave(({ peerId }) => {
      if (this.room !== room) return;
      this.pending.delete(peerId);
      this.peers.delete(peerId);
      if (!this.peers.size) this.setStatus('esperando');
      this.emit('peers');
    });
    room.onError?.((e) => { this.lastError = `${e.code}: ${e.message}`; console.warn('room error', e); this.emit('error', e); });

    hello.onMessage(async (d, ctx) => {
      if (!d) return;
      if (!trusted(ctx)) {
        // Puede llegarme su saludo antes de que él me reconozca a mí: le vuelvo a pedir el directorio.
        if (this.pending.has(ctx.peerId)) this.askDir(ctx.peerId);
        return;
      }
      const canShare = !this.store.dir.partial;
      if (canShare && (d.needDir || (d.dv && d.dv < this.store.dir.version))) dirA.send(this.store.dir, { target: ctx.peerId }).catch(() => {});
      if (d.needDir) return; // primero tiene que reconocernos; después pedirá lo que le falte
      const missing = this.store.missingFor(d.vv || {});
      for (let i = 0; i < missing.length; i += 250) await opsA.send(missing.slice(i, i + 250), { target: ctx.peerId }).catch(() => {});
    });
    opsA.onMessage(async (ops, ctx) => {
      if (!trusted(ctx) || !Array.isArray(ops)) return;
      await this.store.receive(ops);
    });
    dirA.onMessage(async (dir, ctx) => {
      // El directorio se verifica con la firma del admin, así que lo acepto de cualquier par de la sala.
      if (!trusted(ctx) && !this.pending.has(ctx.peerId)) return;
      await this.onDir?.(dir);
    });
    pres.onMessage((d, ctx) => {
      const p = trusted(ctx);
      if (!p) return;
      p.presence = d || {};
      this.emit('presence', { user: p.user, presence: p.presence });
    });
    fileA.onRequest(async (d, ctx) => {
      if (!trusted(ctx)) throw new Error('no autorizado');
      const f = await fileGet(String(d?.hash || ''));
      if (!f) throw new Error('no lo tengo');
      return f.blob;
    });

    this.store.onLocalOp = (op) => { if (this.peers.size) opsA.send([op]).catch(() => {}); };
    clearInterval(this._timer);
    this._timer = setInterval(() => {
      if (this.room !== room) return;
      for (const id of this.peers.keys()) this.sendHello(id);
      for (const id of this.pending.keys()) this.askDir(id);
      if (!settings.localMode && !this.peers.size) {
        const socks = Object.values(getRelaySockets?.() || {});
        const open = socks.filter((s) => s.readyState === 1).length;
        this.setStatus(open ? 'esperando' : 'sin relays');
      }
    }, 30000);
    setTimeout(() => { if (this.room === room && !this.peers.size) this.setStatus('esperando'); }, 4000);
  }

  // Tras recibir un directorio nuevo: admite a los pares que antes eran desconocidos.
  recheckPeers() {
    for (const [peerId, userId] of [...this.pending]) {
      const user = this.userForUid(userId);
      if (user) this._admit?.(peerId, user);
    }
  }

  // Con un directorio provisional, pide el completo (dv:-1 también lo entienden versiones anteriores).
  askDir(peerId) {
    if (this.store.dir.partial) this.a?.hello.send({ vv: this.store.vv(), dv: -1, needDir: true }, { target: peerId }).catch(() => {});
  }

  sendHello(peerId) {
    this.a?.hello.send({ vv: this.store.vv(), dv: this.store.dir.version }, { target: peerId }).catch(() => {});
  }

  broadcastDir(dir) { this.a?.dir.send(dir).catch(() => {}); }

  setPresence(p) {
    this.myPresence = p;
    if (this.peers.size) this.a?.pres.send(p).catch(() => {});
  }

  relayInfo() {
    try {
      const socks = getRelaySockets();
      return Object.entries(socks).map(([url, s]) => ({ url, open: s.readyState === 1 }));
    } catch { return []; }
  }

  // Pide un archivo (por hash) a quien lo tenga.
  async fetchFile(meta, onProgress) {
    const have = await fileGet(meta.hash);
    if (have) return have;
    const targets = [...this.peers.keys()];
    if (!targets.length) throw new Error('Nadie conectado tiene el archivo ahora');
    for (const target of targets) {
      try {
        const data = await this.a.file.request({ hash: meta.hash }, { target, timeoutMs: 120000, onProgress: (p) => onProgress?.(p) });
        const blob = data instanceof Blob ? data : new Blob([data]);
        // Solo se guarda si coincide con la huella SHA-256 del mensaje.
        if ((await sha256Hex(await blob.arrayBuffer())) !== meta.hash) { console.warn('archivo alterado de', target); continue; }
        const rec = { hash: meta.hash, name: meta.name, type: meta.type, size: blob.size, blob };
        await filePut(rec);
        return rec;
      } catch (e) { console.warn('file req', e); }
    }
    throw new Error('Ningún par conectado tiene ese archivo');
  }

  setStatus(s) { if (this.status !== s) { this.status = s; this.emit('status', s); } }

  async stop() {
    clearInterval(this._timer);
    if (this.room) { const r = this.room; this.room = null; try { await r.leave(); } catch {} }
    this.peers.clear();
    this.pending.clear();
    this.setStatus('offline');
    this.emit('peers');
  }
}

// Transporte local (BroadcastChannel) para probar varias pestañas del mismo navegador: ?local=1
class LocalRoom {
  constructor(roomId, uid) {
    this.peerId = randomId(6); this.uid = uid;
    this.bc = new BroadcastChannel('tl-' + roomId);
    this.handlers = { join: [], leave: [] };
    this.actions = new Map();
    this.known = new Map();
    this.pending = new Map();
    this.bc.onmessage = (e) => this._on(e.data);
    this.post({ t: 'join' });
    this.hb = setInterval(() => {
      this.post({ t: 'hb' });
      const now = Date.now();
      for (const [p, ts] of this.known) if (now - ts > 6000) { this.known.delete(p); this.handlers.leave.forEach((h) => h({ peerId: p })); }
    }, 2000);
  }
  post(m, to) { this.bc.postMessage({ ...m, from: this.peerId, uid: this.uid, to: to || null }); }
  _seen(m) {
    const isNew = !this.known.has(m.from);
    this.known.set(m.from, Date.now());
    if (isNew) setTimeout(() => this.handlers.join.forEach((h) => h({ peerId: m.from, userId: m.uid })), 0);
  }
  async _on(m) {
    if (m.to && m.to !== this.peerId) return;
    if (m.t === 'join') { this._seen(m); this.post({ t: 'here' }, m.from); return; }
    if (m.t === 'here' || m.t === 'hb') { this._seen(m); return; }
    if (m.t === 'leave') { this.known.delete(m.from); this.handlers.leave.forEach((h) => h({ peerId: m.from })); return; }
    const ctx = { peerId: m.from, userId: m.uid };
    const a = this.actions.get(m.ns);
    if (m.t === 'msg') a?.msg.forEach((h) => h(m.data, ctx));
    if (m.t === 'req') {
      try { this.post({ t: 'res', id: m.id, ok: true, data: await a.req(m.data, ctx) }, m.from); }
      catch (e) { this.post({ t: 'res', id: m.id, ok: false, err: String(e.message) }, m.from); }
    }
    if (m.t === 'res') { const p = this.pending.get(m.id); if (p) { this.pending.delete(m.id); m.ok ? p.res(m.data) : p.rej(new Error(m.err)); } }
  }
  makeAction(ns) {
    const a = { msg: [], req: null };
    this.actions.set(ns, a);
    return {
      send: async (data, opts = {}) => {
        const tg = opts.target;
        if (Array.isArray(tg)) tg.forEach((t) => this.post({ t: 'msg', ns, data }, t));
        else this.post({ t: 'msg', ns, data }, tg);
      },
      onMessage: (h) => { a.msg.push(h); },
      onRequest: (h) => { a.req = h; },
      request: (data, opts) => new Promise((res, rej) => {
        const id = randomId(6);
        this.pending.set(id, { res, rej });
        this.post({ t: 'req', ns, id, data }, opts.target);
        setTimeout(() => { if (this.pending.delete(id)) rej(new Error('timeout')); }, opts.timeoutMs || 30000);
      }),
    };
  }
  onPeerJoin(h) { this.handlers.join.push(h); }
  onPeerLeave(h) { this.handlers.leave.push(h); }
  onError() {}
  async leave() { this.post({ t: 'leave' }); clearInterval(this.hb); this.bc.close(); }
}
