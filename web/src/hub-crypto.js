/* End-to-end encryption for people and chats. Only WebCrypto, no libraries.
   password → PBKDF2 → two halves: one signs you in, the other locks your private key. The server gets only the first half.
   chat key  = random AES-256, wrapped for every member with ECDH P-256 + HKDF.
   Not here (on purpose, and said in the README): forward secrecy. Whoever gets your password can read stored messages. */
const S = globalThis.crypto.subtle, enc = new TextEncoder(), dec = new TextDecoder();
const EC = { name: 'ECDH', namedCurve: 'P-256' };
export const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
export const b64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const newId = () => Array.from(random(12), (x) => x.toString(16).padStart(2, '0')).join('');

const aes = (raw) => S.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
export async function sealBytes(key, bytes, aad = '') {
  const iv = random(12), ct = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, bytes));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
}
export const openBytes = async (key, u, aad = '') => new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12), additionalData: enc.encode(aad) }, key, u.slice(12)));
export const seal = async (key, obj, aad) => b64(await sealBytes(key, enc.encode(JSON.stringify(obj)), aad));
export const open = async (key, s, aad) => JSON.parse(dec.decode(await openBytes(key, unb64(s), aad)));

/** secret (password or recovery code) → { auth, key } */
async function stretch(secret, salt) {
  const base = await S.importKey('raw', enc.encode(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await S.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: 600000 }, base, 512));
  return { auth: b64(bits.slice(0, 32)), key: await aes(bits.slice(32)) };
}
const importPriv = (pkcs8) => S.importKey('pkcs8', pkcs8, EC, false, ['deriveBits']); // not extractable once imported
const importPub = (s) => S.importKey('raw', unb64(s), EC, false, []);

const ALPHA = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'; // no 0/O, 1/I/L, U
const recSalt = async (handle) => b64((await S.digest('SHA-256', enc.encode(`gomini-recovery:${handle}`))).slice(0, 16));
const cleanCode = (c) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');
export function newCode() { // 24 characters ≈ 117 bits
  let s = '';
  while (s.length < 24) for (const x of random(32)) if (x < 240 && s.length < 24) s += ALPHA[x % 30];
  return s.match(/.{4}/g).join('-');
}

export async function makeAccount(handle, password) {
  const pair = await S.generateKey(EC, true, ['deriveBits']);
  const pkcs8 = new Uint8Array(await S.exportKey('pkcs8', pair.privateKey)), pub = b64(await S.exportKey('raw', pair.publicKey));
  const salt = b64(random(16)), code = newCode();
  const [p, r] = await Promise.all([stretch(password, salt), stretch(cleanCode(code), await recSalt(handle))]);
  return {
    code, priv: await importPriv(pkcs8),
    send: { handle, salt, auth: p.auth, pub, priv: b64(await sealBytes(p.key, pkcs8, 'priv')), recAuth: r.auth, recPriv: b64(await sealBytes(r.key, pkcs8, 'priv')) },
  };
}
export async function passwordKeys(password, salt) {
  const { auth, key } = await stretch(password, salt);
  return { auth, unlock: async (priv) => importPriv(await openBytes(key, unb64(priv), 'priv')) };
}
export async function recoveryKeys(handle, code) {
  const { auth, key } = await stretch(cleanCode(code), await recSalt(handle));
  return {
    recAuth: auth,
    async reset(recPriv, password) {
      const pkcs8 = await openBytes(key, unb64(recPriv), 'priv'), salt = b64(random(16)), p = await stretch(password, salt);
      return { priv: await importPriv(pkcs8), send: { salt, auth: p.auth, priv: b64(await sealBytes(p.key, pkcs8, 'priv')) } };
    },
  };
}

async function shared(priv, pub, thread) {
  const bits = await S.deriveBits({ name: 'ECDH', public: await importPub(pub) }, priv, 256);
  const k = await S.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode(thread), info: enc.encode('gomini chat key v1') }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** people = [{id, pub}] including yourself */
export async function makeChatKey(priv, thread, people) {
  const raw = random(32);
  return { key: await aes(raw), keys: await Promise.all(people.map(async (p) => ({ user: p.id, key: b64(await sealBytes(await shared(priv, p.pub, thread), raw, `${thread}:${p.id}`)) }))) };
}
export const openChatKey = async (priv, thread, me, creatorPub, wrapped) => aes(await openBytes(await shared(priv, creatorPub, thread), unb64(wrapped), `${thread}:${me}`));
/** what a message is bound to: the server cannot move it to another chat, another person or another date */
export const bind = (m) => [m.thread, m.sender, m.id, m.opens || 0, m.burn ? 1 : 0].join(':');

export async function sealFile(bytes) { const raw = random(32); return { key: b64(raw), bytes: await sealBytes(await aes(raw), bytes, 'file') }; }
export const openFile = async (key, bytes) => openBytes(await aes(unb64(key)), bytes, 'file');

/** Two people read this number to each other: if it matches, nobody replaced the keys in between. */
export async function safetyCode(pubA, pubB) {
  const h = new Uint8Array(await S.digest('SHA-256', enc.encode([pubA, pubB].sort().join('|'))));
  return Array.from({ length: 6 }, (_, i) => String(((h[i * 4] << 24 | h[i * 4 + 1] << 16 | h[i * 4 + 2] << 8 | h[i * 4 + 3]) >>> 0) % 100000).padStart(5, '0')).join(' ');
}
