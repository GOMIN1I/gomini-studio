import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHub } from '../hub/server.mjs';
import * as C from '../web/src/hub-crypto.js';
import { busyFrom, commonSlots, merge } from '../web/src/common-time.js';

const dir = mkdtempSync(join(tmpdir(), 'hub-'));
let clock = Date.now();
const hub = createHub({ dir, now: () => clock, limits: false });
await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${hub.server.address().port}/v1/`;
after(() => { hub.close(); rmSync(dir, { recursive: true, force: true }); });
const call = async (token, method, path, body) => { const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
async function join_(handle, password = 'correct horse') {
  const acc = await C.makeAccount(handle, password), r = await call('', 'POST', 'signup', { ...acc.send, name: handle });
  assert.equal(r.status, 200, r.error);
  return { ...acc, token: r.token, id: r.me.id, pub: r.me.pub, handle };
}
const [ann, bob, eve] = await Promise.all(['anna', 'bob', 'eve'].map((h) => join_(h)));
const thread = C.newId();
let key;
const post = async (who, m, k = key) => { const msg = { id: C.newId(), thread, sender: who.id, ...m }; return call(who.token, 'POST', `threads/${thread}/messages`, { ...msg, ct: await C.seal(k, msg.data, C.bind(msg)) }); };
const list = async (who) => (await call(who.token, 'GET', `threads/${thread}/messages`)).messages;

test('password: login, wrong password, unknown nickname', async () => {
  const { salt } = await call('', 'GET', 'salt?handle=anna'), k = await C.passwordKeys('correct horse', salt);
  const r = await call('', 'POST', 'login', { handle: 'anna', auth: k.auth });
  assert.equal(r.status, 200); assert.ok(await k.unlock(r.priv));
  assert.equal((await call('', 'POST', 'login', { handle: 'anna', auth: (await C.passwordKeys('wrong', salt)).auth })).status, 401);
  const a = await call('', 'GET', 'salt?handle=nobody1'), b = await call('', 'GET', 'salt?handle=nobody1');
  assert.equal(a.salt, b.salt); // does not tell whether the account exists
  assert.equal((await call('', 'POST', 'signup', { ...ann.send })).status, 409);
  assert.equal((await call('bad', 'GET', 'me')).status, 401);
});
test('only friends can write; the server never sees the text', async () => {
  const chat = await C.makeChatKey(ann.priv, thread, [ann, bob]); key = chat.key;
  const make = () => call(ann.token, 'POST', 'threads', { id: thread, kind: 'dm', keys: chat.keys });
  assert.equal((await make()).status, 403);
  await call(ann.token, 'POST', 'friends', { user: bob.id });
  assert.equal((await make()).status, 403); // a request is not friendship yet
  assert.equal((await call(bob.token, 'POST', 'friends', { user: ann.id })).friend, true);
  assert.equal((await make()).status, 200);
  assert.equal((await post(ann, { data: { t: 'text', text: 'секретный сценарий' } })).status, 200);
  const t = (await call(bob.token, 'GET', 'threads')).threads[0], [m] = await list(bob);
  assert.equal(t.unread, 1);
  const bobKey = await C.openChatKey(bob.priv, t.id, bob.id, t.creatorPub, t.key);
  assert.equal((await C.open(bobKey, m.ct, C.bind(m))).text, 'секретный сценарий');
  await assert.rejects(C.open(bobKey, m.ct, C.bind({ ...m, sender: bob.id }))); // cannot be passed off as someone else's
  await assert.rejects(C.openChatKey(eve.priv, t.id, bob.id, t.creatorPub, t.key));
  hub.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  for (const f of readdirSync(dir).filter((x) => x.startsWith('hub.db'))) { const raw = readFileSync(join(dir, f)); assert.ok(!raw.includes('секретный') && !raw.includes('correct horse')); }
});
test('strangers cannot read a chat', async () => {
  for (const [m, p] of [['GET', `threads/${thread}/messages`], ['POST', `threads/${thread}/typing`], ['DELETE', `threads/${thread}`]]) assert.equal((await call(eve.token, m, p)).status, 404);
});
test('a shared page: order, snapshot, strangers, nothing readable', async () => {
  const room = C.newId(), at = `threads/${thread}/live/${room}`, aad = `${thread}:live:${room}`, seal = async (t) => C.b64(await C.sealBytes(key, new TextEncoder().encode(t), aad));
  const put = async (who, t, x = {}) => call(who.token, 'POST', at, { ct: await seal(t), from: 'x', ...x }), read = async (who, since = 0) => Promise.all((await call(who.token, 'GET', `${at}?since=${since}`)).updates.map(async (u) => new TextDecoder().decode(await C.openBytes(key, C.unb64(u.ct), aad))));
  const a = await put(ann, 'раз'), b = await put(bob, 'два'); assert.equal(a.prev, 0); assert.equal(b.prev, a.seq);
  assert.deepEqual(await read(bob), ['раз', 'два']); assert.deepEqual(await read(ann, a.seq), ['два']);
  const c = await put(ann, 'раз+два', { upto: b.seq }), d = await put(bob, 'три'); assert.ok(c.seq > b.seq); assert.equal(d.prev, c.seq); assert.deepEqual(await read(bob), ['раз+два', 'три']);
  for (const [m, u] of [['GET', at], ['POST', at], ['POST', `${at}/here`]]) assert.equal((await call(eve.token, m, u, m === 'POST' ? { ct: await seal('взлом') } : undefined)).status, 404);
  assert.equal((await call(ann.token, 'POST', at, { ct: 'не base64' })).status, 400);
  hub.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  for (const f of readdirSync(dir).filter((x) => x.startsWith('hub.db'))) assert.ok(!readFileSync(join(dir, f)).includes('раз+два'));
});
test('capsule stays shut until its date, then arrives as new', async () => {
  const opens = clock + 5 * 864e5, r = await post(ann, { opens, data: { t: 'text', text: 'привет из прошлого' } });
  assert.equal(r.status, 200);
  for (const who of [ann, bob]) { const m = (await list(who)).at(-1); assert.equal(m.sealed, true); assert.equal(m.ct, null); }
  hub.tick(); assert.equal((await list(bob)).at(-1).sealed, true);
  await post(bob, { data: { t: 'text', text: 'позже' } });
  clock = opens + 1; hub.tick();
  const m = (await list(bob)).at(-1);
  assert.equal((await C.open(key, m.ct, C.bind(m))).text, 'привет из прошлого');
  assert.equal((await post(ann, { opens: clock - 5, data: {} })).status, 400);
});
test('one-time note is read once and wiped', async () => {
  const { message } = await post(ann, { burn: true, data: { t: 'text', text: 'код 1234' } });
  assert.equal((await list(bob)).at(-1).ct, null);
  const o = (who) => call(who.token, 'POST', `messages/${message.id}/open`);
  assert.equal((await o(ann)).status, 403); assert.equal((await o(eve)).status, 404);
  assert.equal((await C.open(key, (await o(bob)).ct, C.bind(message))).text, 'код 1234');
  assert.equal((await o(bob)).status, 410);
  clock += 6e4; hub.tick();
  assert.equal(hub.db.prepare('SELECT ct FROM messages WHERE id=?').get(message.id).ct, null);
});
test('files: encrypted, members only', async () => {
  const f = await C.sealFile(new TextEncoder().encode('страница'));
  const up = await (await fetch(`${base}threads/${thread}/blobs`, { method: 'POST', headers: { authorization: `Bearer ${ann.token}` }, body: f.bytes })).json();
  const get = (who) => fetch(`${base}blobs/${up.id}`, { headers: { authorization: `Bearer ${who.token}` } });
  assert.equal(new TextDecoder().decode(await C.openFile(f.key, new Uint8Array(await (await get(bob)).arrayBuffer()))), 'страница');
  assert.equal((await get(eve)).status, 404);
});
test('showcase is for friends', async () => {
  await call(ann.token, 'POST', 'posts', { title: 'Рецепты', doc: { format: 'gomini', pages: [] } });
  const [p] = (await call(bob.token, 'GET', 'users/anna')).posts;
  assert.equal((await call(bob.token, 'GET', `posts/${p.id}`)).post.title, 'Рецепты');
  assert.equal((await call(eve.token, 'GET', `posts/${p.id}`)).status, 404);
  assert.equal((await call(eve.token, 'GET', 'users/anna')).posts.length, 0);
  assert.equal((await call(bob.token, 'DELETE', `posts/${p.id}`)).status, 403);
});
test('recovery code sets a new password and signs other devices out', async () => {
  const r = await C.recoveryKeys('bob', bob.code.toLowerCase().replaceAll('-', ' '));
  const { recPriv } = await call('', 'POST', 'recover', { handle: 'bob', recAuth: r.recAuth }), n = await r.reset(recPriv, 'new password');
  const done = await call('', 'POST', 'reset', { handle: 'bob', recAuth: r.recAuth, ...n.send });
  assert.equal(done.status, 200); assert.equal((await call(bob.token, 'GET', 'me')).status, 401);
  bob.token = done.token;
  const t = (await call(bob.token, 'GET', 'threads')).threads[0];
  assert.ok(await C.openChatKey(n.priv, t.id, bob.id, t.creatorPub, t.key)); // old chats still open
  assert.equal((await call('', 'POST', 'recover', { handle: 'bob', recAuth: (await C.recoveryKeys('bob', C.newCode())).recAuth })).status, 401);
});
test('block hides a person; deleting an account removes the data', async () => {
  await call(bob.token, 'POST', `blocks/${ann.id}`);
  assert.equal((await post(ann, { data: {} })).status, 403);
  assert.equal((await call(ann.token, 'GET', 'users/bob')).status, 404);
  assert.equal((await call(ann.token, 'DELETE', 'me', { auth: eve.send.auth })).status, 401);
  assert.equal((await call(ann.token, 'DELETE', 'me', { auth: ann.send.auth })).status, 200);
  for (const [t, c] of [['users', 'id'], ['messages', 'sender'], ['posts', 'user'], ['blobs', 'owner'], ['sessions', 'user'], ['members', 'user']]) assert.equal(hub.db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE ${c}=?`).get(ann.id).n, 0, t);
  assert.equal(readdirSync(join(dir, 'blobs')).length, 0);
});
test('safety code is the same on both sides', async () => {
  assert.equal(await C.safetyCode(bob.pub, eve.pub), await C.safetyCode(eve.pub, bob.pub));
  assert.match(await C.safetyCode(bob.pub, eve.pub), /^(\d{5} ){5}\d{5}$/);
});
test('common time', () => {
  const h = (d, x) => Date.UTC(2027, 0, d, x);
  const a = { awake: [[h(1, 9), h(1, 21)]], busy: busyFrom([[h(1, 9), h(1, 12)], [h(1, 15), h(1, 16)]], h(1, 0), h(2, 0)) };
  const b = { awake: [[h(1, 11), h(1, 18)]], busy: [[h(1, 13), h(1, 15)]] };
  assert.deepEqual(commonSlots(a, b, 60), [h(1, 12), h(1, 16)]);
  assert.deepEqual(commonSlots(a, b, 180), []);
  assert.deepEqual(merge([[5, 6], [1, 3], [2, 4]]), [[1, 4], [5, 6]]);
});
