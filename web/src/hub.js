import { tr } from './i18n.js';
/* People, chats and page hand-over. Talks straight to a GOMINI Hub; the studio itself keeps working without one. */
import { useSyncExternalStore } from 'react';
import { api, store as app, toast } from './api.js';
import * as C from './hub-crypto.js';
import { busyFrom } from './common-time.js';
import { badge, notifyNow } from './notify.js';
import { currentZone, fromWall, instant, nowWall } from './tz.js';

export const DEFAULT_HUB = import.meta.env.VITE_HUB_URL || '';
let state = { status: 'boot', online: false, url: DEFAULT_HUB, me: null, friends: [], incoming: [], outgoing: [], blocked: [], threads: [], messages: {}, more: {}, typing: {} };
const subs = new Set();
let badged = 0;
const set = (patch) => { state = { ...state, ...patch }; subs.forEach((f) => f()); const n = unreadCount(state); if (n !== badged) badge(badged = n); };
export const useHub = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
export const hub = () => state;
export const unreadCount = (s) => s.threads.reduce((n, t) => n + t.unread, 0) + s.incoming.length;

// ---------- this device: the session and the private key (WebCrypto keeps it non-extractable) ----------
const idb = new Promise((ok, no) => { const r = indexedDB.open('gomini-hub', 1); r.onupgradeneeded = () => { r.result.createObjectStore('kv'); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const kv = async (mode, fn) => { const s = (await idb).transaction('kv', mode).objectStore('kv'); return new Promise((ok, no) => { const r = fn(s); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); };
const load = (k) => kv('readonly', (s) => s.get(k)), save = (k, v) => kv('readwrite', (s) => s.put(v, k)), forget = () => kv('readwrite', (s) => s.clear());
let session = null, pins = {};

// ---------- requests ----------
const LOCAL = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]|[\w-]+\.local$)/;
export function cleanUrl(v) {
  let u; const raw = v.trim();
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `${LOCAL.test(raw) ? 'http' : 'https'}://${raw}`); } catch { throw new Error('Проверь адрес сервера'); }
  if (u.protocol === 'http:' && !LOCAL.test(u.hostname)) throw new Error('Нужен адрес с https://, иначе вход могут перехватить');
  return u.origin;
}
async function raw(method, path, body, url = session?.url || state.url) {
  let r;
  try { r = await fetch(`${url}/v1/${path}`, { method, headers: session ? { authorization: `Bearer ${session.token}` } : {}, body: body == null || body instanceof Uint8Array ? body : JSON.stringify(body) }); }
  catch { throw new Error('Сервер не отвечает. Проверь интернет и адрес'); }
  if (r.ok) return r;
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && session) { await leave(); toast('Сессия закончилась, войди снова'); }
  throw Object.assign(new Error(tr(j.error) || 'Сервер ответил ошибкой'), { status: r.status });
}
const req = async (...a) => (await raw(...a)).json();

// ---------- account ----------
async function enter(url, r, priv) {
  session = { url, token: r.token, id: r.me.id, priv }; pins = {};
  await save('session', session); await save('pins', pins); await save('me', r.me);
  try { localStorage.setItem('gomini:hub', url); } catch { /* private mode */ }
  set({ status: 'in', url, me: r.me });
  await start();
}
async function leave() {
  session = null; keys.clear(); clearTimeout(retry); ctrl?.abort(); await forget().catch(() => {});
  set({ status: 'guest', online: false, me: null, friends: [], incoming: [], outgoing: [], blocked: [], threads: [], messages: {}, more: {}, typing: {} });
}
const checkPassword = (p) => { if (p.length < 10) throw new Error('Пароль: не короче 10 символов'); };
export async function checkHub(v) {
  const url = cleanUrl(v), j = await req('GET', 'health', null, url);
  if (j.name !== 'GOMINI Hub') throw new Error('По этому адресу нет сервера GOMINI');
  set({ url }); return j;
}
/** Returns the recovery code and a function that lets the person in after they have saved it. */
export async function signUp({ url, handle, name, password, invite }) {
  checkPassword(password); url = cleanUrl(url); handle = handle.trim().toLowerCase();
  const acc = await C.makeAccount(handle, password), r = await req('POST', 'signup', { ...acc.send, name, invite }, url);
  return { code: acc.code, done: () => enter(url, r, acc.priv) };
}
export async function signIn({ url, handle, password }) {
  url = cleanUrl(url); handle = handle.trim().toLowerCase();
  const { salt } = await req('GET', `salt?handle=${encodeURIComponent(handle)}`, null, url), k = await C.passwordKeys(password, salt);
  const r = await req('POST', 'login', { handle, auth: k.auth }, url);
  await enter(url, r, await k.unlock(r.priv));
}
export async function recover({ url, handle, code, password }) {
  checkPassword(password); url = cleanUrl(url); handle = handle.trim().toLowerCase();
  const k = await C.recoveryKeys(handle, code), { recPriv } = await req('POST', 'recover', { handle, recAuth: k.recAuth }, url), n = await k.reset(recPriv, password);
  await enter(url, await req('POST', 'reset', { handle, recAuth: k.recAuth, ...n.send }, url), n.priv);
}
export async function signOut() { try { await req('POST', 'logout'); } catch { /* the device forgets the key anyway */ } await leave(); }
export async function deleteAccount(password) {
  const { salt } = await req('GET', `salt?handle=${state.me.handle}`), { auth } = await C.passwordKeys(password, salt);
  // a wrong password must not look like an expired session
  const r = await fetch(`${session.url}/v1/me`, { method: 'DELETE', headers: { authorization: `Bearer ${session.token}` }, body: JSON.stringify({ auth }) });
  if (!r.ok) throw new Error(tr((await r.json().catch(() => ({}))).error) || 'Не получилось удалить');
  await leave();
}
export async function saveProfile(patch) { const { me } = await req('PATCH', 'me', patch); set({ me }); await save('me', me); }

// ---------- people ----------
export const refreshPeople = async () => {
  const was = state.incoming, known = state.asked, next = await req('GET', 'friends'); set({ ...next, asked: true });
  if (known) for (const p of next.incoming) if (!was.some((x) => x.id === p.id)) { if (document.hasFocus()) toast(`${p.name} хочет дружить`); else notifyNow({ title: p.name, body: 'Хочет добавить тебя в друзья', id: `f-${p.id}` }); }
};
export const findPerson = (h) => req('GET', `users/${encodeURIComponent(h.trim().replace(/^@/, '').toLowerCase())}`);
export const askFriend = async (user) => { const r = await req('POST', 'friends', { user }); await refreshPeople(); return r.friend; };
export const removeFriend = async (user) => { await req('DELETE', `friends/${user}`); await refreshPeople(); };
export const setBlocked = async (user, on) => { await req(on ? 'POST' : 'DELETE', `blocks/${user}`); await refreshPeople(); };
export const report = (user, reason) => req('POST', 'reports', { user, reason });
export const safety = (pub) => C.safetyCode(state.me.pub, pub);

// The first key seen for a person is remembered. If the server ever hands out another one, we stop instead of encrypting to it.
function trust(p) {
  if (p.id === session.id) return;
  if (!pins[p.id]) { pins[p.id] = p.pub; save('pins', pins).catch(() => {}); } else if (pins[p.id] !== p.pub) throw new Error(`Ключ @${p.handle} изменился. Сообщение не отправлено: сначала спроси человека другим способом`);
}

// ---------- chats ----------
const keys = new Map(); // thread id → Promise<CryptoKey>
const chatKey = (t) => {
  if (!keys.has(t.id)) { const p = C.openChatKey(session.priv, t.id, session.id, t.creatorPub, t.key); p.catch(() => keys.delete(t.id)); keys.set(t.id, p); }
  return keys.get(t.id);
};
async function read(t, m) {
  if (!m?.ct) return m;
  try { return { ...m, data: await C.open(await chatKey(t), m.ct, C.bind(m)) }; } catch { return { ...m, data: { t: 'broken' } }; }
}
async function dress(t) {
  t.members.forEach((p) => { if (!pins[p.id]) trust(p); });
  let title = '';
  if (t.kind === 'group') try { title = await C.open(await chatKey(t), t.title, `${t.id}:title`); } catch { title = 'Группа'; }
  const peer = t.kind === 'dm' ? t.members.find((m) => m.id !== session.id) : null;
  return { ...t, peer, name: t.kind === 'self' ? 'Себе' : peer?.name || title || 'Чат', last: await read(t, t.last) };
}
let threadsJob = 0;
export async function refreshThreads() {
  const n = ++threadsJob, { threads } = await req('GET', 'threads'), list = await Promise.all(threads.map(dress));
  if (n === threadsJob) set({ threads: list });
}
async function makeThread(kind, people, title) {
  people.forEach(trust);
  const id = C.newId(), { key, keys: wrapped } = await C.makeChatKey(session.priv, id, [state.me, ...people]);
  const { thread } = await req('POST', 'threads', { id, kind, keys: wrapped, ...(kind === 'group' ? { title: await C.seal(key, title, `${id}:title`) } : {}) });
  await refreshThreads(); return thread.id;
}
export async function openChat(person) { return state.threads.find((t) => t.kind === 'dm' && t.peer?.id === person.id)?.id || makeThread('dm', [person]); }
export async function openSelf() { return state.threads.find((t) => t.kind === 'self')?.id || makeThread('self', []); }
export const makeGroup = (title, people) => makeThread('group', people, title);
export const leaveGroup = async (id) => { await req('DELETE', `threads/${id}`); await refreshThreads(); };

export async function loadMessages(id, older = false) {
  const t = state.threads.find((x) => x.id === id); if (!t) return;
  const cur = state.messages[id] || [], r = await req('GET', `threads/${id}/messages${older && cur.length ? `?before=${cur[0].seq}` : ''}`), got = await Promise.all(r.messages.map((m) => read(t, m)));
  const ids = new Set(got.map((m) => m.id)), was = state.messages[id] || [];
  const keep = was.filter((m) => !ids.has(m.id) && (older || !got.length || m.seq < got[0].seq));
  set({ messages: { ...state.messages, [id]: [...keep, ...got].sort((a, b) => a.seq - b.seq) }, more: { ...state.more, ...(older || !was.length ? { [id]: r.more } : {}) } });
}
export async function send(id, data, { opens = 0, burn = false } = {}) {
  const t = state.threads.find((x) => x.id === id); if (!t) throw new Error('Чат не найден');
  t.members.forEach(trust);
  const m = { id: C.newId(), thread: id, sender: session.id, opens, burn };
  await req('POST', `threads/${id}/messages`, { id: m.id, opens, burn, ct: await C.seal(await chatKey(t), data, C.bind(m)) });
  await loadMessages(id); await markRead(id); refreshThreads().catch(() => {});
}
export async function markRead(id) {
  const top = state.messages[id]?.at(-1)?.seq, t = state.threads.find((x) => x.id === id);
  if (!top || !t || (t.seen >= top && !t.unread)) return;
  set({ threads: state.threads.map((x) => (x.id === id ? { ...x, unread: 0, seen: top } : x)) });
  await req('POST', `threads/${id}/read`, { seq: top });
}
let typedAt = 0;
export const typing = (id) => { if (Date.now() - typedAt > 2500) { typedAt = Date.now(); req('POST', `threads/${id}/typing`).catch(() => {}); } };
export async function openNote(m) {
  const t = state.threads.find((x) => x.id === m.thread), { ct } = await req('POST', `messages/${m.id}/open`);
  return C.open(await chatKey(t), ct, C.bind(m));
}

// ---------- pages ----------
const pipe = async (bytes, s) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(s)).arrayBuffer());
export async function sendPage(id, pageId) {
  const { packPage } = await import('./exporter.js'), { doc, skipped } = await packPage(pageId), top = doc.pages[0];
  const f = await C.sealFile(await pipe(new TextEncoder().encode(JSON.stringify(doc)), new CompressionStream('gzip')));
  const up = await req('POST', `threads/${id}/blobs`, f.bytes);
  await send(id, { t: 'page', title: top.title || 'Без названия', icon: top.icon || '📄', count: doc.pages.length, blob: up.id, key: f.key, size: f.bytes.length });
  return skipped.length;
}
export async function takePage(d) {
  const bytes = await C.openFile(d.key, new Uint8Array(await (await raw('GET', `blobs/${d.blob}`)).arrayBuffer()));
  const { importPage } = await import('./exporter.js');
  return importPage(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('gzip'))));
}
export async function publish(pageId) {
  const { packPage, textOf } = await import('./exporter.js'), { doc } = await packPage(pageId, 5e6), top = doc.pages[0];
  await req('POST', 'posts', { title: top.title, icon: top.icon, excerpt: textOf(top).slice(0, 600), doc });
}
export const getPost = async (id) => (await req('GET', `posts/${id}`)).post;
export const dropPost = (id) => req('DELETE', `posts/${id}`);
export async function takePost(id) { const { importPage } = await import('./exporter.js'); return importPage(JSON.stringify((await getPost(id)).doc)); }

// ---------- pages edited together (see live.js) ----------
const watchers = new Set();
export const onRoom = (fn) => { watchers.add(fn); return () => watchers.delete(fn); };
export const hasThread = (id) => state.threads.some((t) => t.id === id);
export async function roomLink(thread, room) {
  const t = state.threads.find((x) => x.id === thread); if (!t) throw new Error('Этот чат больше не доступен');
  const key = await chatKey(t), base = `threads/${thread}/live/${room}`, aad = `${thread}:live:${room}`;
  return {
    seal: async (u8) => C.b64(await C.sealBytes(key, u8, aad)), open: (ct) => C.openBytes(key, C.unb64(ct), aad),
    pull: (since) => req('GET', `${base}?since=${since}`), post: (body) => req('POST', base, body), here: (body) => req('POST', `${base}/here`, body),
  };
}
export const keep = (k, v) => save(k, v), recall = (k) => load(k);
/** A file inside a shared page: encrypted on the server, a plain local file on every device that opened it. */
export async function shareFile(thread, url) {
  const known = await load(`shared:${url}`); if (known) return known;
  const f = await C.sealFile(new Uint8Array(await (await fetch(url)).arrayBuffer())), up = await req('POST', `threads/${thread}/blobs`, f.bytes), name = `hub:${up.id}:${f.key}:${(url.match(/\.([a-z0-9]{1,5})$/i) || [])[1] || 'bin'}`;
  await save(`shared:${url}`, name); await save(`local:${up.id}`, url); return name;
}
const fetching = new Map();
export function localFile(name) {
  const [, id, key, ext] = String(name).split(':'); if (!/^[0-9a-f]{24}$/.test(id || '') || !/^[a-z0-9]{1,5}$/i.test(ext || '')) return Promise.resolve('');
  if (!fetching.has(id)) { const p = (async () => { const have = await load(`local:${id}`); if (have) return have; const bytes = await C.openFile(key, new Uint8Array(await (await raw('GET', `blobs/${id}`)).arrayBuffer())), { url } = await api.upload(new File([bytes], `shared.${ext}`)); await save(`local:${id}`, url); await save(`shared:${url}`, name); return url; })(); p.catch(() => fetching.delete(id)); fetching.set(id, p); }
  return fetching.get(id);
}

// ---------- common time ----------
/** My next days: 9:00–21:00 on my own clock, and merged busy stretches without titles. */
export async function myTime(days = 7) {
  const w = nowWall(), day = (i, h) => fromWall(new Date(Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate() + i, h))).getTime();
  const awake = Array.from({ length: days }, (_, i) => [day(i, 9), day(i, 21)]);
  let rows = []; try { rows = (await api.db('events')).rows; } catch { /* no calendar yet: nothing is busy */ }
  const events = rows.filter((r) => r.props?.start && !r.props.allday && !r.props.done && r.props.start.length > 10).map((r) => { const s = instant(r.props.start).getTime(), e = r.props.end ? instant(r.props.end).getTime() : s + 36e5; return [s, e > s ? e : s + 18e5]; }).filter(([s, e]) => s < awake.at(-1)[1] && e > Date.now());
  return { awake, busy: busyFrom(events, awake[0][0], awake.at(-1)[1]), zone: currentZone() };
}

// ---------- live ----------
let ctrl, retry, wait = 1000;
const later = {}; // several events in a row → one refresh
const soon = (k, fn) => { clearTimeout(later[k]); later[k] = setTimeout(() => { if (session) fn().catch(() => {}); }, 120); };
const viewing = (id) => app.get().route.thread === id && document.visibilityState === 'visible' && document.hasFocus();
async function onLive(ev) {
  if (ev.type === 'live' || ev.type === 'here') { watchers.forEach((f) => f(ev)); return; }
  if (ev.type === 'people') { soon('p', refreshPeople); soon('t', refreshThreads); }
  if (ev.type === 'threads') soon('t', refreshThreads);
  if (ev.type === 'read' && ev.user !== session.id) set({ threads: state.threads.map((t) => (t.id === ev.thread ? { ...t, members: t.members.map((m) => (m.id === ev.user ? { ...m, seen: ev.seq } : m)) } : t)) });
  if (ev.type === 'read' && ev.user === session.id) soon('t', refreshThreads);
  if (ev.type === 'typing') { set({ typing: { ...state.typing, [ev.thread]: { user: ev.user, at: Date.now() } } }); setTimeout(() => set({ typing: { ...state.typing } }), 4100); }
  if (ev.type === 'message') {
    if (state.typing[ev.thread]) set({ typing: { ...state.typing, [ev.thread]: null } });
    soon(`m${ev.thread}`, async () => {
      if (state.messages[ev.thread]) await loadMessages(ev.thread);
      await refreshThreads();
      if (ev.quiet || (ev.sender === session.id && !ev.capsule)) return;
      if (viewing(ev.thread)) return markRead(ev.thread);
      const t = state.threads.find((x) => x.id === ev.thread); if (!t) return;
      const text = ev.capsule ? 'Капсула открылась' : preview(t.last);
      if (document.hasFocus()) toast(`${t.name}: ${text}`.slice(0, 90)); else notifyNow({ title: t.name, body: text, route: `#/people/${t.id}`, id: `m-${t.id}` });
    });
  }
}
async function listen() {
  clearTimeout(retry); ctrl?.abort(); const mine = ctrl = new AbortController(), alive = () => session && ctrl === mine;
  let dog;
  try {
    const r = await fetch(`${session.url}/v1/events`, { headers: { authorization: `Bearer ${session.token}` }, signal: mine.signal });
    if (r.status === 401) { await leave(); toast('Войди в аккаунт снова'); return; }
    if (!r.ok) throw new Error('offline');
    await Promise.all([refreshPeople(), refreshThreads()]);
    for (const id of Object.keys(state.messages)) loadMessages(id).catch(() => {});
    if (!alive()) return;
    set({ online: true }); wait = 1000;
    const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '';
    for (;;) {
      clearTimeout(dog); dog = setTimeout(() => mine.abort(), 50e3); // the server pings every 20 s; silence means a dead line
      const { done, value } = await rd.read(); if (done) break;
      buf += dec.decode(value, { stream: true }); const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) if (l && alive()) onLive(JSON.parse(l));
    }
  } catch { /* reconnect below */ }
  clearTimeout(dog);
  if (!alive()) return;
  set({ online: false }); retry = setTimeout(listen, wait); wait = Math.min(wait * 2, 30e3);
}
async function start() { listen(); }
let booted = false;
export async function bootHub() {
  if (booted) return; booted = true;
  try { session = await load('session'); pins = (await load('pins')) || {}; } catch { session = null; }
  let url = DEFAULT_HUB; try { url = localStorage.getItem('gomini:hub') || url; } catch { /* private mode */ }
  if (!session) return set({ status: 'guest', url });
  set({ status: 'in', url: session.url, me: (await load('me').catch(() => null)) || { id: session.id, name: '', handle: '', pub: '' } });
  window.addEventListener('online', () => { if (session && !state.online) { wait = 1000; listen(); } });
  start();
  try { const { me } = await req('GET', 'me'); set({ me }); save('me', me); } catch { /* offline: the last known profile stays */ }
  return undefined;
}

export function preview(m) {
  if (!m) return '';
  if (m.burned) return 'Записка прочитана';
  if (m.sealed) return 'Капсула';
  if (m.burn) return 'Одноразовая записка';
  const d = m.data || {};
  return { text: d.text, page: `${d.icon || ''} ${d.title}`, card: d.item?.title, live: `Правим вместе: ${d.title}`, window: 'Ищем общее время', accept: `Добавлено: ${d.title}`, broken: 'Не удалось расшифровать' }[d.t] || 'Новое сообщение';
}
