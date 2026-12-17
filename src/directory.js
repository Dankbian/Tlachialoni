// Directorio del equipo: miembros, claves envueltas y firma del admin.
// El directorio NO contiene secretos en claro: cada miembro tiene la clave del equipo
// y su clave de firma cifradas con una clave derivada de SU contraseña (PBKDF2 600k).
import { importUserIdentity } from 'trystero';
import {
  b64, b64u, unb64, utf8, fromUtf8, randomBytes, randomId, deriveWrapKey, encryptJson, decryptJson,
  genSigningPair, signObj, verifyObj, deflateB64u, inflateB64u,
} from './crypto.js';

const COLORS = ['#e62737', '#0078a8', '#b47800', '#22915a', '#7b3fa0', '#c2185b', '#d35400', '#00838f', '#2a5db0', '#7d6b12'];

export const normUser = (u) => (u || '').trim().toLowerCase();
export const validUser = (u) => /^[a-z0-9_.-]{2,24}$/i.test((u || '').trim());

function unsigned(dir) { const { sig, ...rest } = dir; return rest; }

async function uidFor(privJwk) { return (await importUserIdentity(privJwk)).userId; }

async function wrapFor(username, password, payload) {
  const salt = b64(randomBytes(16));
  const key = await deriveWrapKey(username, password, salt);
  return { salt, key, wrapped: await encryptJson(key, payload) };
}

export async function signDir(dir, adminSk) {
  const d = unsigned(dir);
  return { ...d, sig: await signObj(adminSk, d) };
}

// Verifica firma; si hay un directorio previo, exige mismo equipo/admin y versión mayor.
export async function verifyDir(dir, prev) {
  if (!dir || dir.v !== 1 || !dir.teamId || !dir.adminPub || !dir.members || !dir.sig) return false;
  if (dir.partial) return false;
  if (prev) {
    if (prev.teamId !== dir.teamId) return false;
    if (prev.partial) {
      // Desde un enlace personal: el admin debe ser el de la huella, y vale la misma versión.
      if ((await adminHash(dir.adminPub)) !== prev.adminHash || dir.admin !== prev.admin) return false;
      if (dir.version < prev.version) return false;
    } else {
      if (prev.adminPub.x !== dir.adminPub.x || prev.adminPub.y !== dir.adminPub.y) return false;
      if (dir.version <= prev.version) return false;
    }
  }
  const admin = dir.members[dir.admin];
  if (!admin || admin.pub.x !== dir.adminPub.x || admin.pub.y !== dir.adminPub.y) return false;
  return verifyObj(dir.adminPub, unsigned(dir), dir.sig);
}

export async function createTeam({ teamName, adminUser, adminPass }) {
  const username = normUser(adminUser);
  const teamKey = b64(randomBytes(32));
  const pair = await genSigningPair();
  const w = await wrapFor(username, adminPass, { k: teamKey, sk: pair.priv, e: 1 });
  const dir = {
    v: 1, teamId: randomId(12), teamName, version: 1, epoch: 1, updatedAt: Date.now(),
    admin: username, adminPub: pair.pub,
    members: {
      [username]: { name: adminUser.trim(), role: 'admin', pub: pair.pub, uid: await uidFor(pair.priv), salt: w.salt, wrapped: w.wrapped, color: COLORS[0], createdAt: Date.now() },
    },
    vault: null,
  };
  dir.vault = await encryptJson(w.key, { [username]: adminPass });
  const signed = await signDir(dir, pair.priv);
  return { dir: signed, session: { username, wrapKey: w.key, teamKey, sk: pair.priv, epoch: 1 } };
}

// Desbloquea con usuario+contraseña.
export async function unlock(dir, username, password) {
  username = normUser(username);
  const m = dir.members[username];
  if (!m || m.removed) throw new Error('Usuario o contraseña incorrectos');
  const key = await deriveWrapKey(username, password, m.salt);
  return unlockWithKey(dir, username, key);
}
export async function unlockWithKey(dir, username, wrapKey) {
  const m = dir.members[username];
  if (!m || m.removed) throw new Error('Usuario o contraseña incorrectos');
  let p;
  try { p = await decryptJson(wrapKey, m.wrapped); } catch { throw new Error('Usuario o contraseña incorrectos'); }
  return { username, wrapKey, teamKey: p.k, sk: p.sk, epoch: p.e };
}

const requireAdmin = (dir, s) => { if (s.username !== dir.admin) throw new Error('Solo el admin puede hacer esto'); };

export async function readVault(dir, session) {
  requireAdmin(dir, session);
  return decryptJson(session.wrapKey, dir.vault);
}

async function bump(dir, session, mut) {
  const next = structuredClone(dir);
  await mut(next);
  next.version = dir.version + 1;
  next.updatedAt = Date.now();
  return signDir(next, session.sk);
}

export async function addMember(dir, session, { username, password, role = 'member' }) {
  requireAdmin(dir, session);
  const u = normUser(username);
  if (!validUser(u)) throw new Error('Nombre de usuario inválido (2-24 caracteres: letras, números, _ . -)');
  if (dir.members[u] && !dir.members[u].removed) throw new Error('Ese usuario ya existe');
  const pair = await genSigningPair();
  const w = await wrapFor(u, password, { k: session.teamKey, sk: pair.priv, e: dir.epoch });
  const vault = await readVault(dir, session);
  vault[u] = password;
  const used = new Set(Object.values(dir.members).map((m) => m.color));
  const color = COLORS.find((c) => !used.has(c)) || COLORS[Object.keys(dir.members).length % COLORS.length];
  return bump(dir, session, async (d) => {
    d.members[u] = { name: username.trim(), role, pub: pair.pub, uid: await uidFor(pair.priv), salt: w.salt, wrapped: w.wrapped, color, createdAt: Date.now() };
    d.vault = await encryptJson(session.wrapKey, vault);
  });
}

// Re-envuelve la entrada de un miembro con una contraseña nueva (misma clave de firma).
export async function resetPassword(dir, session, username, newPassword) {
  requireAdmin(dir, session);
  const u = normUser(username);
  const m = dir.members[u];
  if (!m || m.removed) throw new Error('No existe ese usuario');
  const vault = await readVault(dir, session);
  const oldKey = u === session.username ? session.wrapKey : await deriveWrapKey(u, vault[u], m.salt);
  const payload = await decryptJson(oldKey, m.wrapped);
  const w = await wrapFor(u, newPassword, payload);
  vault[u] = newPassword;
  const isSelf = u === session.username;
  const next = await bump(dir, session, async (d) => {
    d.members[u].salt = w.salt;
    d.members[u].wrapped = w.wrapped;
    d.vault = await encryptJson(isSelf ? w.key : session.wrapKey, vault);
  });
  if (isSelf) session.wrapKey = w.key;
  return next;
}

// Elimina un miembro y ROTA la clave del equipo (el eliminado ya no puede conectarse).
export async function removeMember(dir, session, username) {
  requireAdmin(dir, session);
  const u = normUser(username);
  if (u === dir.admin) throw new Error('No puedes eliminar al admin');
  if (!dir.members[u] || dir.members[u].removed) throw new Error('No existe ese usuario');
  return rotateKey(dir, session, (d) => {
    d.members[u] = { ...d.members[u], removed: true, removedAt: Date.now(), wrapped: null, salt: null };
  });
}

export async function rotateKey(dir, session, extraMut) {
  requireAdmin(dir, session);
  const vault = await readVault(dir, session);
  const newKey = b64(randomBytes(32));
  const epoch = dir.epoch + 1;
  const next = await bump(dir, session, async (d) => {
    if (extraMut) extraMut(d);
    for (const [u, m] of Object.entries(d.members)) {
      if (m.removed) { delete vault[u]; continue; }
      const oldKey = u === session.username ? session.wrapKey : await deriveWrapKey(u, vault[u], m.salt);
      const payload = await decryptJson(oldKey, m.wrapped);
      m.wrapped = await encryptJson(oldKey, { ...payload, k: newKey, e: epoch });
    }
    d.epoch = epoch;
    d.vault = await encryptJson(session.wrapKey, vault);
  });
  session.teamKey = newKey;
  session.epoch = epoch;
  return next;
}

// Enlaces de invitación: van en el fragmento (#), que el navegador nunca envía a ningún servidor.
//
// Hay dos formatos:
//  - Completo (#join=): el directorio entero firmado, con las cuentas cifradas de todos.
//    Mide miles de caracteres y crece con cada miembro.
//  - Personal (#i=): solo la cuenta de UNA persona, en binario compacto (~450 caracteres).
//    Con él se puede entrar y conectarse a la sala; el directorio completo llega después
//    de cualquier compañero en línea y se acepta solo si lo firmó el admin cuya huella
//    viene en el enlace. Además expone menos: no lleva las cuentas cifradas de los demás.
export async function inviteCode(dir) { return deflateB64u(JSON.stringify(dir)); }

// Huella de la clave pública del admin: primeros 16 bytes de SHA-256(x || y).
async function adminHash(pub) {
  const h = await crypto.subtle.digest('SHA-256', new Uint8Array([...unb64(pub.x), ...unb64(pub.y)]));
  return b64u(new Uint8Array(h).slice(0, 16));
}

const INVITE_FORMAT = 1;
class Writer {
  constructor() { this.b = []; }
  bytes(a) { for (const x of a) this.b.push(x); return this; }
  uint(n) { do { let x = n & 0x7f; n = Math.floor(n / 128); if (n) x |= 0x80; this.b.push(x); } while (n); return this; }
  str(s) { const u = utf8(s); return this.uint(u.length).bytes(u); }
  blob(a) { return this.uint(a.length).bytes(a); }
  out() { return new Uint8Array(this.b); }
}
class Reader {
  constructor(b) { this.b = b; this.i = 0; }
  bytes(n) { if (this.i + n > this.b.length) throw new Error('corto'); const r = this.b.slice(this.i, this.i + n); this.i += n; return r; }
  uint() { let n = 0, m = 1, x; do { x = this.bytes(1)[0]; n += (x & 0x7f) * m; m *= 128; } while (x & 0x80); return n; }
  str() { return fromUtf8(this.bytes(this.uint())); }
  blob() { return this.bytes(this.uint()); }
}

// Enlace personal de un miembro (lo genera quien tenga el directorio completo, normalmente el admin).
export async function personalInvite(dir, username) {
  const u = normUser(username);
  const m = dir.members[u];
  if (!m || m.removed || !m.wrapped) throw new Error('No existe ese usuario');
  if (dir.partial) throw new Error('Todavía no tienes el directorio completo');
  const w = new Writer()
    .uint(INVITE_FORMAT)
    .bytes(unb64(dir.teamId))
    .bytes(unb64(await adminHash(dir.adminPub)))
    .uint(dir.version).uint(dir.epoch)
    .str(dir.teamName).str(dir.members[dir.admin]?.name || dir.admin).str(m.name)
    .bytes(unb64(m.salt))
    .bytes(unb64(m.wrapped.iv))
    .blob(unb64(m.wrapped.ct));
  return b64u(w.out());
}

// Directorio provisional ("stub") a partir de un enlace personal: sin firma, solo sirve para
// entrar y unirse a la sala hasta recibir el directorio completo de un compañero.
function stubFromPersonal(code) {
  const r = new Reader(unb64(code));
  if (r.uint() !== INVITE_FORMAT) throw new Error('Formato de invitación desconocido');
  const teamId = b64u(r.bytes(12));
  const adminHashV = b64u(r.bytes(16));
  const version = r.uint(), epoch = r.uint();
  const teamName = r.str(), adminName = r.str(), name = r.str();
  const admin = normUser(adminName);
  const salt = b64(r.bytes(16));
  const wrapped = { iv: b64(r.bytes(12)), ct: b64(r.blob()) };
  const u = normUser(name);
  if (!validUser(u) || !validUser(admin)) throw new Error('Invitación inválida');
  const members = { [u]: { name, role: u === admin ? 'admin' : 'member', pub: null, salt, wrapped, color: COLORS[1] } };
  if (u !== admin) members[admin] = { name: adminName, role: 'admin', pub: null, color: COLORS[0] };
  return { v: 1, partial: true, teamId, teamName, version, epoch, admin, adminHash: adminHashV, members, updatedAt: Date.now() };
}

// ¿Se puede usar este directorio guardado? (completo y firmado, o provisional bien formado)
export async function usableDir(dir) {
  if (dir?.partial) return !!(dir.teamId && dir.adminHash && dir.admin && dir.members && Object.values(dir.members).some((m) => m.wrapped));
  return verifyDir(dir);
}

// Al entrar con un directorio provisional, completa la clave pública propia (sale de la privada).
export function fillStub(dir, session) {
  if (!dir.partial) return;
  const { kty, crv, x, y } = session.sk;
  dir.members[session.username].pub = { kty, crv, x, y };
}

// Acepta un enlace completo, uno personal o solo el código.
export async function parseInvite(text) {
  text = text.trim();
  const mi = text.match(/[#&]i=([A-Za-z0-9_-]+)/);
  if (mi) return stubFromPersonal(mi[1]);
  const mj = text.match(/[#&]join=([A-Za-z0-9_-]+)/);
  const code = mj ? mj[1] : text;
  let dir;
  try { dir = JSON.parse(await inflateB64u(code)); }
  catch {
    if (mj) throw new Error('Invitación inválida o alterada');
    try { return stubFromPersonal(code); } catch { throw new Error('Invitación inválida o alterada'); }
  }
  if (!(await verifyDir(dir))) throw new Error('Invitación inválida o alterada');
  return dir;
}
