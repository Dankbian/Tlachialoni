// Criptografía: derivación de claves, cifrado AES-GCM y firmas ECDSA P-256.
const enc = new TextEncoder();
const dec = new TextDecoder();
export const utf8 = (s) => enc.encode(s);
export const fromUtf8 = (b) => dec.decode(b);

export function b64(bytes) {
  bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function unb64(str) {
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
export const b64u = (bytes) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));
export const randomId = (n = 12) => b64u(randomBytes(n));

// Contraseña aleatoria legible (sin caracteres ambiguos). 16 chars ≈ 91 bits.
export function randomPassword(len = 16) {
  const alpha = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const out = [];
  while (out.length < len) {
    const b = randomBytes(1)[0];
    if (b < alpha.length * Math.floor(256 / alpha.length)) out.push(alpha[b % alpha.length]);
  }
  return out.join('').replace(/(.{4})(?!$)/g, '$1-');
}

// JSON canónico (claves ordenadas) para firmar.
export function canon(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
}

export const PBKDF2_ITER = 600000;

export async function deriveWrapKey(username, password, saltB64) {
  const base = await crypto.subtle.importKey('raw', utf8(password), 'PBKDF2', false, ['deriveKey']);
  const salt = new Uint8Array([...unb64(saltB64), ...utf8('|' + username.toLowerCase())]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITER },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function aesEncrypt(key, bytes) {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  return { iv: b64(iv), ct: b64(ct) };
}
export async function aesDecrypt(key, box) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct)));
}
export const encryptJson = async (key, obj) => aesEncrypt(key, utf8(JSON.stringify(obj)));
export const decryptJson = async (key, box) => JSON.parse(fromUtf8(await aesDecrypt(key, box)));

export async function genSigningPair() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
  return { priv: { kty: priv.kty, crv: priv.crv, x: priv.x, y: priv.y, d: priv.d }, pub: { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y } };
}

const privCache = new Map();
const pubCache = new Map();
async function importPriv(jwk) {
  if (!privCache.has(jwk.d)) privCache.set(jwk.d, crypto.subtle.importKey('jwk', { ...jwk, key_ops: ['sign'], ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']));
  return privCache.get(jwk.d);
}
async function importPub(jwk) {
  const id = jwk.x + jwk.y;
  if (!pubCache.has(id)) pubCache.set(id, crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, key_ops: ['verify'], ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']));
  return pubCache.get(id);
}
export async function signObj(privJwk, obj) {
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await importPriv(privJwk), utf8(canon(obj)));
  return b64(sig);
}
export async function verifyObj(pubJwk, obj, sigB64) {
  try {
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await importPub(pubJwk), unb64(sigB64), utf8(canon(obj)));
  } catch { return false; }
}

export async function sha256Hex(buf) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Compresión para enlaces de invitación.
export async function deflateB64u(str) {
  const cs = new Blob([utf8(str)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return b64u(new Uint8Array(await new Response(cs).arrayBuffer()));
}
export async function inflateB64u(s) {
  const ds = new Blob([unb64(s)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return fromUtf8(new Uint8Array(await new Response(ds).arrayBuffer()));
}

// ---------- Mensajes directos cifrados de extremo a extremo ----------
// Cada par de miembros comparte una clave: ECDH P-256 entre la clave privada de uno y la pública
// del otro (las mismas del directorio firmado), pasada por HKDF con separación de dominio, de modo
// que nunca se usa igual para firmar que para cifrar. Solo esos dos pueden calcularla.
const dmKeys = new Map();
export async function dmKey(myPriv, myUser, theirPub, theirUser) {
  if (!theirPub?.x) throw new Error('Todavía no tengo la clave de esa persona (falta el directorio completo)');
  const id = myPriv.x + '|' + theirPub.x + theirPub.y;
  if (!dmKeys.has(id)) dmKeys.set(id, (async () => {
    const priv = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: myPriv.x, y: myPriv.y, d: myPriv.d, ext: true }, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    const pub = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: theirPub.x, y: theirPub.y, ext: true }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
    const base = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: utf8([myUser, theirUser].sort().join('|')), info: utf8('tlachialoni-dm-v1') },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  })());
  const p = dmKeys.get(id);
  p.catch(() => dmKeys.delete(id));
  return p;
}
// El remitente y el destinatario van como datos autenticados: no se puede reenviar el mensaje como si fuera de otro par.
export async function dmSeal(key, from, to, obj) {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(from + '>' + to) }, key, utf8(JSON.stringify(obj)));
  return { iv: b64(iv), ct: b64(ct) };
}
export async function dmOpen(key, from, to, box) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv), additionalData: utf8(from + '>' + to) }, key, unb64(box.ct));
  return JSON.parse(fromUtf8(new Uint8Array(pt)));
}
// Archivos de un mensaje directo: se cifran con una clave propia que solo viaja dentro del mensaje.
export async function sealFile(bytes) {
  const raw = randomBytes(32), iv = randomBytes(12);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  return { ct, k: b64(raw), iv: b64(iv) };
}
export async function openFile(bytes, k, iv) {
  const key = await crypto.subtle.importKey('raw', unb64(k), 'AES-GCM', false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, bytes));
}
