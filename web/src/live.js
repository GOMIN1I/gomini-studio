/* One page, several people. The document is a Yjs CRDT, so edits made at the same moment or offline merge by themselves.
   The hub only stores and forwards encrypted updates. Every studio also keeps a normal local copy of the page. */
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { BlockNoteEditor } from '@blocknote/core';
import { blocksToYXmlFragment } from '@blocknote/core/yjs';
import { api, go } from './api.js';
import * as C from './hub-crypto.js';
import * as H from './hub.js';

const COLORS = ['#e8503a', '#3563e9', '#0aa17f', '#c14fd6', '#f08a24', '#1f9fd0', '#7a55e8', '#6fae3a'];
export const colorOf = (id) => COLORS[[...String(id)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];
const FILES = ['image', 'video', 'audio', 'file'];
const mapFiles = async (blocks, fn) => Promise.all((blocks || []).map(async (b) => ({ ...b, ...(FILES.includes(b.type) && b.props?.url ? { props: { ...b.props, url: await fn(b.props.url) } } : {}), children: await mapFiles(b.children, fn) })));
/** What goes into the local database: shared files point at local copies again. */
export const toLocal = (blocks) => mapFiles(blocks, async (u) => (u.startsWith('hub:') ? (await H.localFile(u).catch(() => '')) || u : u));
export const toShared = (thread, blocks) => mapFiles(blocks, (u) => (u.startsWith('/media/') ? H.shareFile(thread, u) : u));
export const resolveFile = async (u) => (u.startsWith('hub:') ? H.localFile(u) : u);
export const uploadShared = async (thread, file) => H.shareFile(thread, (await api.upload(file)).url);

export async function openRoom({ thread, room }) {
  const doc = new Y.Doc(), aware = new Awareness(doc), me = H.hub().me, from = `${doc.clientID}`, subs = new Set();
  const saved = await H.recall(`live:${room}`).catch(() => null);
  if (saved?.state) Y.applyUpdate(doc, saved.state, 'remote');
  let applied = saved?.applied || 0, acked = saved?.acked || null, dirty = !!saved?.dirty, count = 0, queue = [], timer, saver, hereTimer, closed = false, busy = false, retry, job = Promise.resolve();
  let state = { ready: !!saved?.state, online: false, people: [], error: '' };
  const set = (p) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
  const store = () => { clearTimeout(saver); saver = setTimeout(write, 400); };
  const write = () => H.keep(`live:${room}`, { state: Y.encodeStateAsUpdate(doc), applied, acked, dirty }).catch(() => {});
  let link = null; const getLink = async () => (link ||= await H.roomLink(thread, room));

  /** Everything that touches the numbering runs one after another. */
  const run = (fn) => { job = job.then(() => (closed ? null : fn())).catch((e) => { set({ online: false, error: e.status === 403 || e.status === 404 || e.status === 413 ? e.message : '' }); clearTimeout(retry); if (!closed && ![403, 404, 413].includes(e.status)) retry = setTimeout(sync, 3000); }); return job; };
  const pull = async () => { const l = await getLink(), { updates } = await l.pull(applied); for (const u of updates) { Y.applyUpdate(doc, await l.open(u.ct), 'remote'); applied = Math.max(applied, u.seq); count++; } };
  const flush = async () => {
    if (!queue.length && !dirty) return;
    const l = await getLink(), sent = queue, body = queue.length && !busy ? Y.mergeUpdates(queue) : Y.encodeStateAsUpdate(doc, acked || undefined);
    queue = []; busy = true; // until the answer comes, a failure has to resend from the last confirmed state
    const vector = Y.encodeStateVector(doc);
    try { const r = await l.post({ ct: await l.seal(body), from }); if (r.prev <= applied) applied = r.seq; else await pull(); count++; acked = vector; dirty = queue.length > 0; busy = false; store(); } catch (e) { queue = [...sent, ...queue]; dirty = true; store(); throw e; }
    if (count > 200) { count = 0; await pull(); const upto = applied, r = await l.post({ ct: await l.seal(Y.encodeStateAsUpdate(doc)), from, upto }); applied = Math.max(applied, r.seq); }
  };
  const sync = () => run(async () => { await pull(); await flush(); set({ ready: true, online: true, error: '' }); here(); });
  doc.on('update', (u, origin) => { store(); if (origin === 'remote') return; queue.push(u); dirty = true; clearTimeout(timer); timer = setTimeout(() => run(flush), 160); });

  const people = () => { const seen = new Map(); aware.getStates().forEach((s, id) => { if (s.user && id !== doc.clientID) seen.set(s.user.id, s.user); }); set({ people: [...seen.values()] }); };
  const here = () => { clearTimeout(hereTimer); hereTimer = setTimeout(async () => { if (closed || !H.hub().online) return; try { const l = await getLink(); await l.here({ from, ct: await l.seal(encodeAwarenessUpdate(aware, [doc.clientID])) }); } catch { /* the next move sends it again */ } }, 180); };
  aware.on('update', ({ added, updated, removed }, origin) => { people(); if (origin === 'remote') { if (added.length) here(); } else if ([...added, ...updated, ...removed].includes(doc.clientID)) here(); });
  const user = { id: me.id, name: me.name || me.handle, color: colorOf(me.id) }; aware.setLocalStateField('user', user);

  const off = H.onRoom((ev) => {
    if (ev.room !== room || ev.thread !== thread || ev.from === from) return;
    if (ev.type === 'here') { getLink().then((l) => l.open(ev.ct)).then((u) => !closed && applyAwarenessUpdate(aware, u, 'remote')).catch(() => {}); return; }
    run(async () => { if (ev.seq <= applied) return; if (!ev.ct || ev.prev > applied) return void await pull(); Y.applyUpdate(doc, await (await getLink()).open(ev.ct), 'remote'); applied = ev.seq; count++; store(); });
  });
  let was = null; const watchNet = () => { const on = H.hub().online && H.hasThread(thread); if (on === was) return; was = on; if (on) sync(); else set({ online: false }); };
  const poll = setInterval(watchNet, 400); watchNet();
  return {
    doc, aware, user, fragment: doc.getXmlFragment('doc'), meta: doc.getMap('meta'), get: () => state, subscribe: (f) => { subs.add(f); return () => subs.delete(f); },
    async close() {
      if (closed) return; clearTimeout(timer); clearInterval(poll); clearTimeout(retry); clearTimeout(saver); off();
      await write(); if (H.hub().online) await run(flush); await write();
      try { removeAwarenessStates(aware, [doc.clientID], 'local'); clearTimeout(hereTimer); const l = await getLink(); if (H.hub().online) await l.here({ from, ct: await l.seal(encodeAwarenessUpdate(aware, [doc.clientID])) }); } catch { /* the others see it time out */ }
      closed = true; aware.destroy(); doc.destroy();
    },
  };
}

/** Turns a page into a shared one and invites the chat. */
export async function shareLive(thread, pageId, schema) {
  const page = await api.page(pageId); let { _live: live } = page.props || {};
  if (page.kind !== 'page' || page.special) throw new Error('Вместе можно править обычные страницы');
  if (live && live.thread !== thread) throw new Error('Эту страницу уже правят в другом чате. Сначала отвяжи её');
  if (!live) {
    live = { thread, room: C.newId() };
    const blocks = await toShared(thread, page.content?.length ? page.content : [{ type: 'paragraph' }]);
    const doc = new Y.Doc(), ed = BlockNoteEditor.create({ schema }); blocksToYXmlFragment(ed, blocks, doc.getXmlFragment('doc'));
    doc.getMap('meta').set('title', page.title || ''); doc.getMap('meta').set('icon', page.icon || '📄');
    const l = await H.roomLink(thread, live.room), state = Y.encodeStateAsUpdate(doc), r = await l.post({ ct: await l.seal(state) });
    await H.keep(`live:${live.room}`, { state, applied: r.seq, acked: Y.encodeStateVector(doc), dirty: false }); await H.keep(`livepage:${live.room}`, pageId);
    await api.update(pageId, { props: { _live: live } });
  }
  await H.send(thread, { t: 'live', room: live.room, title: page.title || 'Без названия', icon: page.icon || '📄' });
}
export async function joinLive(thread, d) {
  if (!/^[0-9a-f]{24}$/.test(d.room || '')) throw new Error('Приглашение повреждено');
  const had = await H.recall(`livepage:${d.room}`);
  if (had) { try { const p = await api.page(had); if (!p.trashed_at && p.props?._live?.room === d.room) return go(had); } catch { /* deleted: make it again */ } }
  const p = await api.create({ title: String(d.title || '').slice(0, 300), icon: String(d.icon || '📄').slice(0, 8), props: { _live: { thread, room: d.room } } });
  await H.keep(`livepage:${d.room}`, p.id); return go(p.id);
}
