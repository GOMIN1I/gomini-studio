#!/usr/bin/env node
/* GOMINI Hub: accounts, friends, chats and page hand-over between studios.
   Messages, group names and pages arrive here already encrypted; this server only stores and forwards them.
   It does see: nicknames, profiles, showcase posts, who writes to whom, when, and how much.
   env: GOMINI_HUB_PORT (4750) · GOMINI_HUB_HOST (127.0.0.1) · GOMINI_HUB_DATA (./hub-data) · GOMINI_HUB_PROXY=1 behind a reverse proxy
        GOMINI_HUB_INVITE (optional sign-up code) · GOMINI_HUB_QUOTA_MB (files per person, 300) */
import http from 'node:http';
import { randomBytes, scryptSync, timingSafeEqual, createHash, createHmac } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DAY = 864e5, JSON_MAX = 512e3, POST_MAX = 8e6, BLOB_MAX = 60e6, CT_MAX = 96e3, LIVE_MAX = 8e6;
class Fail extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const fail = (code, msg) => { throw new Fail(code, msg); };
const sha = (s) => createHash('sha256').update(s).digest('hex');
const id = () => randomBytes(12).toString('hex');
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const b64 = (v, min, max, what) => (typeof v === 'string' && v.length >= min && v.length <= max && B64.test(v) ? v : fail(400, `Неверное поле: ${what}`));
const str = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max);
const isId = (v) => typeof v === 'string' && /^[0-9a-f]{24}$/.test(v);
export const HANDLE = /^[a-z][a-z0-9_]{2,19}$/;
const RESERVED = new Set(['admin', 'administrator', 'support', 'help', 'moderator', 'system', 'official', 'security', 'gomini', 'gomini_studio']);

export function createHub({ dir, invite = '', proxy = false, quota = 300e6, now = Date.now, limits = true } = {}) {
  mkdirSync(join(dir, 'blobs'), { recursive: true });
  const db = new DatabaseSync(join(dir, 'hub.db'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, handle TEXT UNIQUE NOT NULL, name TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '',
      salt TEXT NOT NULL, auth TEXT NOT NULL, pub TEXT NOT NULL, priv TEXT NOT NULL, rec_auth TEXT NOT NULL, rec_priv TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, seen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS friends(a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, ok INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY(a, b));
    CREATE TABLE IF NOT EXISTS blocks(a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(a, b));
    CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY, by_user TEXT, about TEXT, reason TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY, kind TEXT NOT NULL, pair TEXT UNIQUE, title TEXT NOT NULL DEFAULT '', creator TEXT NOT NULL, creator_pub TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS members(thread TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(thread, user));
    CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, seq INTEGER UNIQUE NOT NULL, thread TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, sender TEXT NOT NULL, ct TEXT, opens INTEGER NOT NULL DEFAULT 0, sealed INTEGER NOT NULL DEFAULT 0, burn INTEGER NOT NULL DEFAULT 0, burned INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS m_thread ON messages(thread, seq);
    CREATE TABLE IF NOT EXISTS blobs(id TEXT PRIMARY KEY, thread TEXT NOT NULL, owner TEXT NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS live(seq INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, room TEXT NOT NULL, ct TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS l_room ON live(thread, room, seq);
    CREATE TABLE IF NOT EXISTS posts(id TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '', excerpt TEXT NOT NULL DEFAULT '', doc TEXT NOT NULL, at INTEGER NOT NULL);`);
  const prep = new Map();
  const q = (sql) => { let s = prep.get(sql); if (!s) prep.set(sql, s = db.prepare(sql)); return s; };
  const one = (sql, ...a) => q(sql).get(...a), all = (sql, ...a) => q(sql).all(...a), run = (sql, ...a) => q(sql).run(...a);
  const tx = (fn) => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  let pepper = one("SELECT value FROM meta WHERE key='pepper'")?.value;
  if (!pepper) { pepper = randomBytes(32).toString('hex'); run("INSERT INTO meta VALUES('pepper', ?)", pepper); }
  const blobFile = (b) => join(dir, 'blobs', b);

  // ---------- secrets ----------
  const hash = (secret) => { const s = randomBytes(16); return `${s.toString('hex')}:${scryptSync(secret, s, 32).toString('hex')}`; };
  const same = (secret, stored) => { const [s, h] = stored.split(':'); return timingSafeEqual(scryptSync(secret, Buffer.from(s, 'hex'), 32), Buffer.from(h, 'hex')); };
  const DUMMY = hash(randomBytes(32).toString('hex'));

  // ---------- rate limits (in memory, per minute-ish window) ----------
  const hits = new Map();
  const limit = (key, max, ms) => {
    if (!limits) return;
    const t = now(), h = hits.get(key);
    if (!h || h.until < t) { hits.set(key, { n: 1, until: t + ms }); return; }
    if (++h.n > max) fail(429, 'Слишком часто. Подожди немного и попробуй снова');
  };

  // ---------- live connections ----------
  const live = new Map(); // user -> Set(res)
  const push = (users, ev) => { const m = `${JSON.stringify(ev)}\n`; for (const u of new Set(users)) for (const r of live.get(u) || []) r.write(m); };
  const kick = (user) => { for (const r of live.get(user) || []) r.end(); };
  const membersOf = (t) => all('SELECT user FROM members WHERE thread=?', t).map((m) => m.user);

  // ---------- people ----------
  const card = (u) => ({ id: u.id, handle: u.handle, name: u.name, bio: u.bio, status: u.status, avatar: u.avatar, link: u.link, pub: u.pub });
  const userById = (u) => one('SELECT * FROM users WHERE id=?', u);
  const blocked = (a, b) => !!one('SELECT 1 x FROM blocks WHERE (a=? AND b=?) OR (a=? AND b=?)', a, b, b, a);
  const areFriends = (a, b) => !!one('SELECT 1 x FROM friends WHERE ok=1 AND ((a=? AND b=?) OR (a=? AND b=?))', a, b, b, a);
  const unfriend = (a, b) => run('DELETE FROM friends WHERE (a=? AND b=?) OR (a=? AND b=?)', a, b, b, a);
  const friendIds = (u) => all('SELECT a, b FROM friends WHERE ok=1 AND (a=? OR b=?)', u, u).map((f) => (f.a === u ? f.b : f.a));
  const newSession = (u) => { const t = randomBytes(32).toString('base64url'); run('INSERT INTO sessions VALUES(?,?,?)', sha(t), u, now()); return t; };
  const profileFields = (b) => {
    const out = {};
    if ('name' in b) out.name = str(b.name, 40) || fail(400, 'Имя не может быть пустым');
    if ('bio' in b) out.bio = str(b.bio, 300);
    if ('status' in b) out.status = str(b.status, 60);
    if ('link' in b) { out.link = str(b.link, 200); if (out.link && !/^https?:\/\/[^\s]+$/i.test(out.link)) fail(400, 'Ссылка должна начинаться с https://'); }
    if ('avatar' in b) { out.avatar = String(b.avatar || ''); if (out.avatar && !(out.avatar.length < 90e3 && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(out.avatar))) fail(400, 'Не получилось сохранить фото'); }
    return out;
  };

  // ---------- messages ----------
  const nextSeq = () => (one('SELECT MAX(seq) m FROM messages').m || 0) + 1;
  // a sealed capsule and an unread one-time note are listed without their contents
  const view = (m) => ({ id: m.id, seq: m.seq, thread: m.thread, sender: m.sender, at: m.at, opens: m.opens, sealed: !!m.sealed, burn: !!m.burn, burned: !!m.burned, ct: m.sealed || m.burn ? null : m.ct });
  const member = (t, u) => one('SELECT * FROM members WHERE thread=? AND user=?', isId(t) ? t : '', u) || fail(404, 'Чат не найден');
  function threadView(t, u) {
    const me = one('SELECT * FROM members WHERE thread=? AND user=?', t.id, u);
    const last = one('SELECT * FROM messages WHERE thread=? ORDER BY seq DESC LIMIT 1', t.id);
    return {
      id: t.id, kind: t.kind, title: t.title, creator: t.creator, creatorPub: t.creator_pub, key: me.key, seen: me.seen, at: last?.at || t.at, last: last ? view(last) : null,
      unread: one('SELECT COUNT(*) n FROM messages WHERE thread=? AND seq>? AND sender<>? AND sealed=0', t.id, me.seen, u).n,
      members: all('SELECT u.*, m.seen AS m_seen FROM members m JOIN users u ON u.id=m.user WHERE m.thread=?', t.id).map((x) => ({ ...card(x), seen: x.m_seen })),
    };
  }
  function dropThread(t) {
    for (const b of all('SELECT id FROM blobs WHERE thread=?', t)) rmSync(blobFile(b.id), { force: true });
    run('DELETE FROM blobs WHERE thread=?', t); run('DELETE FROM threads WHERE id=?', t);
  }

  /** Opens due capsules (they come back as fresh messages at the end of the chat) and wipes notes that were read. */
  function tick() {
    const t = now();
    for (const m of all('SELECT * FROM messages WHERE sealed=1 AND opens<=?', t)) {
      run('UPDATE messages SET sealed=0, seq=?, at=? WHERE id=?', nextSeq(), t, m.id);
      push(membersOf(m.thread), { type: 'message', thread: m.thread, capsule: true, sender: m.sender });
    }
    run('UPDATE messages SET ct=NULL WHERE burned>0 AND burned<? AND ct IS NOT NULL', t - 30e3);
    run('DELETE FROM sessions WHERE seen<?', t - 90 * DAY);
    for (const [k, h] of hits) if (h.until < t) hits.delete(k);
  }

  async function body(req, max = JSON_MAX) {
    const parts = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > max) fail(413, 'Слишком большой запрос'); parts.push(c); }
    try { const j = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); return j && typeof j === 'object' && !Array.isArray(j) ? j : fail(400, 'Неверный запрос'); } catch (e) { if (e instanceof Fail) throw e; return fail(400, 'Неверный запрос'); }
  }

  async function route(req, res, url) {
    const [, a, b, c, d, e] = url.pathname.split('/').filter(Boolean), M = req.method, is = (m, x) => M === m && a === x;
    const ip = (proxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress;
    const ok = (o = { ok: true }) => { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };

    if (is('GET', 'health')) return ok({ ok: true, name: 'GOMINI Hub', version: 1, invite: !!invite });
    if (is('POST', 'signup')) {
      limit(`up:${ip}`, 6, 36e5);
      const x = await body(req);
      if (invite && x.invite !== invite) fail(403, 'Нужен код приглашения этого сервера');
      const handle = str(x.handle, 20).toLowerCase();
      if (!HANDLE.test(handle)) fail(400, 'Ник: от 3 до 20 латинских букв, цифр или _, первая буква');
      if (RESERVED.has(handle) || one('SELECT 1 x FROM users WHERE handle=?', handle)) fail(409, 'Этот ник занят');
      const u = { id: id(), name: str(x.name, 40) || handle, salt: b64(x.salt, 20, 40, 'salt'), auth: hash(b64(x.auth, 40, 60, 'auth')), pub: b64(x.pub, 80, 100, 'pub'), priv: b64(x.priv, 100, 400, 'priv'), rec: hash(b64(x.recAuth, 40, 60, 'recAuth')), recPriv: b64(x.recPriv, 100, 400, 'recPriv') };
      run('INSERT INTO users(id,handle,name,salt,auth,pub,priv,rec_auth,rec_priv,created) VALUES(?,?,?,?,?,?,?,?,?,?)', u.id, handle, u.name, u.salt, u.auth, u.pub, u.priv, u.rec, u.recPriv, now());
      return ok({ token: newSession(u.id), me: card(userById(u.id)) });
    }
    if (is('GET', 'salt')) {
      limit(`salt:${ip}`, 40, 6e5);
      const h = str(url.searchParams.get('handle'), 20).toLowerCase();
      // an unknown nickname gets a stable made-up salt, so this does not reveal who has an account
      return ok({ salt: one('SELECT salt FROM users WHERE handle=?', h)?.salt || createHmac('sha256', pepper).update(h).digest().subarray(0, 16).toString('base64') });
    }
    if (is('POST', 'login') || is('POST', 'recover') || is('POST', 'reset')) {
      const x = await body(req), h = str(x.handle, 20).toLowerCase();
      limit(`in:${ip}`, 30, 6e5); limit(`in:${h}:${ip}`, 8, 6e5);
      const u = one('SELECT * FROM users WHERE handle=?', h), rec = a !== 'login';
      const good = same(b64(rec ? x.recAuth : x.auth, 40, 60, 'auth'), u ? (rec ? u.rec_auth : u.auth) : DUMMY);
      if (!u || !good) fail(401, rec ? 'Ник или код восстановления не подошёл' : 'Ник или пароль не подошёл');
      if (a === 'recover') return ok({ recPriv: u.rec_priv });
      if (a === 'reset') {
        run('UPDATE users SET salt=?, auth=?, priv=? WHERE id=?', b64(x.salt, 20, 40, 'salt'), hash(b64(x.auth, 40, 60, 'auth')), b64(x.priv, 100, 400, 'priv'), u.id);
        run('DELETE FROM sessions WHERE user=?', u.id); kick(u.id);
      }
      return ok({ token: newSession(u.id), me: card(u), priv: a === 'reset' ? x.priv : u.priv });
    }

    // ---------- everything below needs a session ----------
    const token = sha((req.headers.authorization || '').replace(/^Bearer /, ''));
    const s = one('SELECT * FROM sessions WHERE token=?', token) || fail(401, 'Нужно войти снова');
    if (now() - s.seen > 36e5) run('UPDATE sessions SET seen=? WHERE token=?', now(), token);
    const me = s.user;
    limit(`all:${me}`, 900, 6e4);
    const other = (v) => { const u = isId(v) && v !== me && userById(v); return u || fail(404, 'Человек не найден'); };

    if (is('GET', 'events')) {
      if ((live.get(me)?.size || 0) >= 12) fail(429, 'Открыто слишком много окон');
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      res.write('{"type":"hello"}\n');
      if (!live.has(me)) live.set(me, new Set());
      live.get(me).add(res);
      const ping = setInterval(() => res.write('{"type":"ping"}\n'), 20e3);
      res.on('close', () => { clearInterval(ping); live.get(me)?.delete(res); if (!live.get(me)?.size) live.delete(me); });
      return undefined;
    }
    if (is('POST', 'logout')) { run('DELETE FROM sessions WHERE token=?', token); return ok(); }
    if (a === 'me') {
      if (M === 'GET') return ok({ me: card(userById(me)) });
      if (M === 'PATCH') {
        const f = profileFields(await body(req));
        for (const [k, v] of Object.entries(f)) run(`UPDATE users SET ${k}=? WHERE id=?`, v, me); // keys come from profileFields only
        push([me, ...friendIds(me)], { type: 'people' });
        return ok({ me: card(userById(me)) });
      }
      if (M === 'DELETE') {
        limit(`del:${me}`, 6, 6e5);
        if (!same(b64((await body(req)).auth, 40, 60, 'auth'), userById(me).auth)) fail(401, 'Пароль не подошёл');
        const mine = all('SELECT t.* FROM threads t JOIN members m ON m.thread=t.id WHERE m.user=?', me), tell = new Set(friendIds(me));
        for (const t of mine) membersOf(t.id).forEach((u) => tell.add(u));
        tx(() => {
          for (const t of mine) if (t.kind !== 'group' || membersOf(t.id).length === 1) dropThread(t.id);
          for (const f of all('SELECT id FROM blobs WHERE owner=?', me)) rmSync(blobFile(f.id), { force: true });
          run('DELETE FROM blobs WHERE owner=?', me); run('DELETE FROM messages WHERE sender=?', me); run('DELETE FROM users WHERE id=?', me);
        });
        kick(me); tell.delete(me); push(tell, { type: 'people' });
        return ok();
      }
    }
    if (is('GET', 'users') && b) {
      limit(`find:${me}`, 40, 6e4);
      const u = one('SELECT * FROM users WHERE handle=?', str(b, 20).toLowerCase());
      if (!u || (u.id !== me && blocked(me, u.id))) fail(404, 'Никого с таким ником нет');
      const f = areFriends(me, u.id), full = f || u.id === me;
      return ok({ user: { ...card(u), ...(full ? {} : { status: '' }) }, friend: f, posts: full ? all('SELECT id, title, icon, excerpt, at FROM posts WHERE user=? ORDER BY at DESC', u.id) : [] });
    }
    if (a === 'friends') {
      if (M === 'GET') {
        const list = (sql) => all(sql, me).map(card);
        return ok({
          friends: friendIds(me).map((u) => ({ ...card(userById(u)), online: live.has(u) })),
          incoming: list('SELECT u.* FROM friends f JOIN users u ON u.id=f.a WHERE f.b=? AND f.ok=0'), outgoing: list('SELECT u.* FROM friends f JOIN users u ON u.id=f.b WHERE f.a=? AND f.ok=0'),
          blocked: list('SELECT u.* FROM blocks x JOIN users u ON u.id=x.b WHERE x.a=?'),
        });
      }
      if (M === 'POST' && !b) {
        limit(`ask:${me}`, 30, 36e5);
        const u = other((await body(req)).user);
        if (blocked(me, u.id)) fail(404, 'Человек не найден');
        const back = one('SELECT * FROM friends WHERE a=? AND b=?', u.id, me);
        if (back) run('UPDATE friends SET ok=1 WHERE a=? AND b=?', u.id, me);
        else run('INSERT OR IGNORE INTO friends VALUES(?,?,0,?)', me, u.id, now());
        push([me, u.id], { type: 'people' });
        return ok({ friend: !!back });
      }
      if (M === 'DELETE') { const u = other(b); unfriend(me, u.id); push([me, u.id], { type: 'people' }); return ok(); }
    }
    if (a === 'blocks') {
      const u = other(b);
      if (M === 'POST') { run('INSERT OR IGNORE INTO blocks VALUES(?,?)', me, u.id); unfriend(me, u.id); push([me, u.id], { type: 'people' }); return ok(); }
      if (M === 'DELETE') { run('DELETE FROM blocks WHERE a=? AND b=?', me, u.id); push([me], { type: 'people' }); return ok(); }
    }
    if (is('POST', 'reports')) {
      limit(`rep:${me}`, 10, 36e5);
      const x = await body(req), u = other(x.user);
      run('INSERT INTO reports VALUES(?,?,?,?,?)', id(), me, u.id, str(x.reason, 2000) || fail(400, 'Напиши, что случилось'), now());
      return ok();
    }

    if (a === 'threads') {
      if (!b && M === 'GET') return ok({ threads: all('SELECT t.* FROM threads t JOIN members m ON m.thread=t.id WHERE m.user=?', me).map((t) => threadView(t, me)).sort((x, y) => y.at - x.at) });
      if (!b && M === 'POST') {
        limit(`new:${me}`, 60, 36e5);
        const x = await body(req), kind = ['dm', 'group', 'self'].includes(x.kind) ? x.kind : fail(400, 'Неверный чат');
        const keys = Array.isArray(x.keys) ? x.keys.map((k) => ({ user: String(k?.user), key: b64(k?.key, 40, 200, 'key') })) : [];
        const users = new Set(keys.map((k) => k.user));
        if (!isId(x.id) || users.size !== keys.length || !users.has(me)) fail(400, 'Неверный чат');
        const rest = [...users].filter((u) => u !== me);
        if (kind === 'self' ? rest.length : kind === 'dm' ? rest.length !== 1 : rest.length < 1 || rest.length > 49) fail(400, 'Неверный состав чата');
        for (const u of rest) if (!areFriends(me, u)) fail(403, 'Писать можно только друзьям');
        const pair = kind === 'group' ? null : [me, ...rest].sort().join(':');
        const had = pair && one('SELECT * FROM threads WHERE pair=?', pair);
        if (had) return ok({ thread: threadView(had, me) });
        if (one('SELECT 1 x FROM threads WHERE id=?', x.id)) fail(409, 'Попробуй ещё раз');
        tx(() => {
          run('INSERT INTO threads VALUES(?,?,?,?,?,?,?)', x.id, kind, pair, kind === 'group' ? b64(x.title, 20, 600, 'title') : '', me, userById(me).pub, now());
          for (const k of keys) run('INSERT INTO members(thread,user,key) VALUES(?,?,?)', x.id, k.user, k.key);
        });
        push(users, { type: 'threads' });
        return ok({ thread: threadView(one('SELECT * FROM threads WHERE id=?', x.id), me) });
      }
      const mem = member(b, me), t = one('SELECT * FROM threads WHERE id=?', b);
      if (M === 'DELETE' && !c) {
        if (t.kind !== 'group') fail(400, 'Выйти можно только из группы');
        run('DELETE FROM members WHERE thread=? AND user=?', b, me);
        const left = membersOf(b);
        if (!left.length) dropThread(b);
        push([me, ...left], { type: 'threads' });
        return ok();
      }
      if (c === 'messages' && M === 'GET') {
        const before = Number(url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
        const list = all('SELECT * FROM messages WHERE thread=? AND seq<? ORDER BY seq DESC LIMIT 60', b, before);
        return ok({ messages: list.reverse().map(view), more: list.length === 60 });
      }
      if (c === 'messages' && M === 'POST') {
        limit(`msg:${me}`, 120, 6e4);
        const x = await body(req), users = membersOf(b);
        if (t.kind === 'dm') { const peer = users.find((u) => u !== me); if (!peer || !areFriends(me, peer)) fail(403, 'Писать можно только друзьям'); }
        if (!isId(x.id)) fail(400, 'Неверное сообщение');
        const ct = b64(x.ct, 24, CT_MAX, 'ct'), opens = Math.floor(Number(x.opens) || 0), burn = x.burn ? 1 : 0;
        if (opens && (opens <= now() || opens > now() + 10 * 366 * DAY)) fail(400, 'Дата капсулы: от завтра до десяти лет вперёд');
        if (burn && (t.kind !== 'dm' || opens)) fail(400, 'Одноразовая записка бывает только в личном чате');
        const had = one('SELECT * FROM messages WHERE id=?', x.id);
        if (had) return had.thread === b && had.sender === me ? ok({ message: view(had) }) : fail(409, 'Попробуй ещё раз'); // a retry after a lost answer
        run('INSERT INTO messages(id,seq,thread,sender,ct,opens,sealed,burn,at) VALUES(?,?,?,?,?,?,?,?,?)', x.id, nextSeq(), b, me, ct, opens, opens ? 1 : 0, burn, now());
        const m = one('SELECT * FROM messages WHERE id=?', x.id);
        push(users, { type: 'message', thread: b, sender: me });
        return ok({ message: view(m) });
      }
      if (c === 'read' && M === 'POST') {
        const top = one('SELECT MAX(seq) m FROM messages WHERE thread=?', b).m || 0, seq = Math.min(top, Math.floor(Number((await body(req)).seq) || 0));
        if (seq > mem.seen) { run('UPDATE members SET seen=? WHERE thread=? AND user=?', seq, b, me); push(membersOf(b), { type: 'read', thread: b, user: me, seq }); }
        return ok();
      }
      // a page edited together: encrypted Yjs updates in order; `upto` replaces everything up to that number with one snapshot
      if (c === 'live' && isId(d)) {
        const users = membersOf(b);
        if (t.kind === 'dm') { const peer = users.find((u) => u !== me); if (!peer || !areFriends(me, peer)) fail(403, 'Править вместе можно только с друзьями'); }
        if (M === 'GET' && !e) { const since = Number(url.searchParams.get('since')) || 0; return ok({ updates: all('SELECT seq, ct FROM live WHERE thread=? AND room=? AND seq>? ORDER BY seq', b, d, since) }); }
        if (M === 'POST' && e === 'here') {
          const x = await body(req); push(users, { type: 'here', thread: b, room: d, from: str(x.from, 40), ct: b64(x.ct, 24, 32e3, 'ct') }); return ok();
        }
        if (M === 'POST' && !e) {
          const x = await body(req, LIVE_MAX + 1e3), ct = b64(x.ct, 24, LIVE_MAX, 'ct'), upto = Math.floor(Number(x.upto) || 0);
          const r = tx(() => {
            if (upto) run('DELETE FROM live WHERE thread=? AND room=? AND seq<=?', b, d, upto);
            const have = one('SELECT COALESCE(SUM(LENGTH(ct)),0) n, MAX(seq) m FROM live WHERE thread=? AND room=?', b, d);
            if (have.n + ct.length > LIVE_MAX * 3) fail(413, 'Страница слишком большая для совместной правки');
            return { prev: have.m || 0, seq: Number(run('INSERT INTO live(thread,room,ct,at) VALUES(?,?,?,?)', b, d, ct, now()).lastInsertRowid) };
          });
          push(users, { type: 'live', thread: b, room: d, from: str(x.from, 40), seq: r.seq, prev: upto ? 0 : r.prev, ...(ct.length < 64e3 && !upto ? { ct } : {}) });
          return ok(r);
        }
      }
      if (c === 'typing' && M === 'POST') { push(membersOf(b).filter((u) => u !== me), { type: 'typing', thread: b, user: me }); return ok(); }
      if (c === 'blobs' && M === 'POST') {
        const used = one('SELECT COALESCE(SUM(size),0) n FROM blobs WHERE owner=?', me).n, max = Math.min(BLOB_MAX, quota - used);
        if (max <= 0 || Number(req.headers['content-length']) > max) fail(413, max < BLOB_MAX ? 'На сервере закончилось место для твоих файлов' : 'Страница больше 60 МБ');
        const key = id(); let n = 0;
        try {
          await pipeline(req, new Transform({ transform(ch, _, cb) { n += ch.length; cb(n > max ? new Fail(413, 'Страница слишком большая') : null, ch); } }), createWriteStream(blobFile(key)));
          run('INSERT INTO blobs VALUES(?,?,?,?,?)', key, b, me, n, now());
        } catch (e) { rmSync(blobFile(key), { force: true }); throw e; }
        return ok({ id: key });
      }
    }
    if (is('POST', 'messages') && c === 'open') {
      const m = isId(b) && one('SELECT * FROM messages WHERE id=?', b);
      if (!m || !m.burn) fail(404, 'Записка не найдена');
      member(m.thread, me);
      if (m.sender === me) fail(403, 'Записку открывает получатель');
      if (!m.ct || m.burned) fail(410, 'Записку уже прочитали');
      run('UPDATE messages SET burned=? WHERE id=?', now(), b);
      setTimeout(() => { try { run('UPDATE messages SET ct=NULL WHERE id=?', b); } catch { /* closed; tick() wipes it after a restart */ } }, 2000).unref();
      push(membersOf(m.thread), { type: 'message', thread: m.thread, quiet: true, sender: m.sender });
      return ok({ ct: m.ct });
    }
    if (is('GET', 'blobs')) {
      const f = isId(b) && one('SELECT * FROM blobs WHERE id=?', b);
      if (!f || !existsSync(blobFile(f.id))) fail(404, 'Файл уже удалён');
      member(f.thread, me);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': statSync(blobFile(f.id)).size, 'cache-control': 'no-store' });
      return pipeline(createReadStream(blobFile(f.id)), res);
    }
    if (a === 'posts') {
      if (M === 'POST' && !b) {
        limit(`post:${me}`, 20, 36e5);
        const x = await body(req, POST_MAX), doc = JSON.stringify(x.doc);
        if (x.doc?.format !== 'gomini') fail(400, 'Неверная страница');
        if (one('SELECT COUNT(*) n FROM posts WHERE user=?', me).n >= 50) fail(400, 'На витрине уже 50 страниц');
        run('INSERT INTO posts VALUES(?,?,?,?,?,?,?)', id(), me, str(x.title, 200) || 'Без названия', str(x.icon, 16), str(x.excerpt, 600), doc, now());
        push(friendIds(me), { type: 'people' });
        return ok();
      }
      const p = isId(b) && one('SELECT * FROM posts WHERE id=?', b);
      if (!p || (p.user !== me && !areFriends(me, p.user))) fail(404, 'Страница не найдена');
      if (M === 'GET') return ok({ post: { ...p, doc: JSON.parse(p.doc) } });
      if (M === 'DELETE') { if (p.user !== me) fail(403, 'Это чужая страница'); run('DELETE FROM posts WHERE id=?', b); return ok(); }
    }
    return fail(404, 'Неизвестный запрос');
  }

  const server = http.createServer(async (req, res) => {
    // any studio may connect: access is by bearer token, cookies are never used
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('x-content-type-options', 'nosniff');
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-methods': 'GET,POST,PATCH,DELETE', 'access-control-allow-headers': 'authorization,content-type', 'access-control-max-age': '86400' }); return res.end(); }
    try {
      const url = new URL(req.url, 'http://hub');
      if (!url.pathname.startsWith('/v1/')) fail(404, 'GOMINI Hub');
      await route(req, res, url);
    } catch (e) {
      if (!(e instanceof Fail)) console.error('[hub]', req.method, req.url?.split('?')[0], e.message);
      if (res.headersSent) return res.destroy();
      res.writeHead(e instanceof Fail ? e.code : 500, { 'content-type': 'application/json', connection: 'close' });
      res.end(JSON.stringify({ error: e instanceof Fail ? e.message : 'На сервере ошибка' }));
    }
    return undefined;
  });
  const timer = setInterval(tick, 5000); timer.unref();
  return { server, db, tick, close: () => { clearInterval(timer); for (const u of live.keys()) kick(u); server.closeAllConnections?.(); server.close(); db.close(); } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const E = process.env, port = Number(E.GOMINI_HUB_PORT || E.PORT || 4750), host = E.GOMINI_HUB_HOST || '127.0.0.1';
  const dir = E.GOMINI_HUB_DATA || join(process.cwd(), 'hub-data');
  const hub = createHub({ dir, invite: E.GOMINI_HUB_INVITE || '', proxy: E.GOMINI_HUB_PROXY === '1', quota: (Number(E.GOMINI_HUB_QUOTA_MB) || 300) * 1e6 });
  if (process.argv[2] === 'reports') {
    for (const r of hub.db.prepare('SELECT r.at, a.handle AS from_user, b.handle AS about, r.reason FROM reports r LEFT JOIN users a ON a.id=r.by_user LEFT JOIN users b ON b.id=r.about ORDER BY r.at DESC').all()) console.log(new Date(r.at).toISOString(), `@${r.from_user} → @${r.about}:`, r.reason);
    process.exit(0);
  }
  hub.server.listen(port, host, () => console.log(`GOMINI Hub → http://${host}:${port}`));
}
