// Device sync endpoints for the Node/cloud server — same protocol as the native app's LAN sync (DeviceSync.swift):
// last-writer-wins per page / database / metric / setting, tombstones for deletions, media copied both ways.
//   POST /sync {since, changes, device} → {now, changes, media, name}     GET|PUT /sync/media/<name>     GET /sync/ping
// Auth: header X-Gomini-Key == GOMINI_MCP_KEY (or GOMINI_SYNC_KEY).
import { createWriteStream, createReadStream, existsSync, readdirSync, statSync, renameSync } from 'node:fs';
import { join, basename } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { db, now, MEDIA_DIR } from './db.mjs';

const LOCAL_KEYS = new Set(['syncCode', 'pairedMac', 'deviceSync', 'lastSync', 'lastSyncLog']);
const KEY = () => process.env.GOMINI_SYNC_KEY || process.env.GOMINI_MCP_KEY || '';
const safeName = (name) => basename(String(name || 'file')).replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(-80) || 'file';
const q = (sql, ...a) => db.prepare(sql).all(...a);
const one = (sql, ...a) => db.prepare(sql).get(...a);
const run = (sql, ...a) => db.prepare(sql).run(...a);

export function changes(since) {
  return {
    pages: q('SELECT * FROM pages WHERE updated_at > ?', since),
    databases: q('SELECT * FROM databases WHERE updated_at > ?', since),
    metrics: q('SELECT * FROM metrics WHERE updated_at > ?', since),
    settings: q('SELECT * FROM settings WHERE updated_at > ?', since).filter((s) => !LOCAL_KEYS.has(s.key)),
    tombstones: q('SELECT * FROM tombstones WHERE at > ?', since),
  };
}

export function apply(c) {
  const ids = [];
  db.exec('BEGIN');
  try {
    for (const t of c.tombstones || []) {
      if (!t.id || !t.at) continue;
      const local = one('SELECT updated_at FROM pages WHERE id = ?', t.id)?.updated_at;
      if (local && local > t.at) continue;
      run('DELETE FROM pages WHERE id = ?', t.id); run('DELETE FROM databases WHERE id = ?', t.id); run('DELETE FROM metrics WHERE entity_id = ?', t.id);
      run('INSERT OR REPLACE INTO tombstones(id, at) VALUES(?, ?)', t.id, t.at);
      ids.push(t.id);
    }
    for (const p of c.pages || []) {
      if (!p.id || !p.updated_at) continue;
      const tomb = one('SELECT at FROM tombstones WHERE id = ?', p.id)?.at;
      if (tomb && tomb >= p.updated_at) continue;
      const local = one('SELECT updated_at FROM pages WHERE id = ?', p.id)?.updated_at;
      if (local && local >= p.updated_at) continue;
      run(`INSERT OR REPLACE INTO pages(id, parent_id, kind, db_id, title, icon, cover, props, content, text, special, hub, sort, created_at, updated_at, trashed_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        p.id, p.parent_id ?? null, p.kind ?? 'page', p.db_id ?? null, p.title ?? '', p.icon ?? null, p.cover ?? null, p.props ?? '{}', p.content ?? '[]',
        p.text ?? '', p.special ?? null, p.hub ?? 0, p.sort ?? 0, p.created_at, p.updated_at, p.trashed_at ?? null);
      ids.push(p.id);
    }
    for (const d of c.databases || []) {
      if (!d.id || !d.updated_at) continue;
      const local = one('SELECT updated_at FROM databases WHERE id = ?', d.id)?.updated_at;
      if (local && local >= d.updated_at) continue;
      run('INSERT OR REPLACE INTO databases(id, schema, views, settings, updated_at) VALUES(?,?,?,?,?)', d.id, d.schema ?? '[]', d.views ?? '[]', d.settings ?? '{}', d.updated_at);
      ids.push(d.id);
    }
    for (const m of c.metrics || []) {
      if (!m.entity_id || !m.date || !m.key || !m.updated_at) continue;
      const local = one('SELECT updated_at FROM metrics WHERE entity_id = ? AND date = ? AND key = ?', m.entity_id, m.date, m.key)?.updated_at;
      if (local && local >= m.updated_at) continue;
      run('INSERT OR REPLACE INTO metrics(entity_id, date, key, value, updated_at) VALUES(?,?,?,?,?)', m.entity_id, m.date, m.key, m.value ?? null, m.updated_at);
    }
    for (const s of c.settings || []) {
      if (!s.key || LOCAL_KEYS.has(s.key) || !s.updated_at) continue;
      const local = one('SELECT updated_at FROM settings WHERE key = ?', s.key)?.updated_at;
      if (local && local >= s.updated_at) continue;
      run('INSERT OR REPLACE INTO settings(key, value, updated_at) VALUES(?,?,?)', s.key, s.value ?? null, s.updated_at);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return ids;
}

const mediaList = () => (existsSync(MEDIA_DIR) ? readdirSync(MEDIA_DIR).filter((n) => !n.startsWith('.')) : []);
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };

/** Returns true if the request was a /sync request (handled). */
export async function handleSync(req, res, url, broadcast = () => {}) {
  if (!url.pathname.startsWith('/sync')) return false;
  const key = KEY();
  if (!key || req.headers['x-gomini-key'] !== key) { json(res, 401, { error: 'wrong code' }); return true; }
  if (url.pathname === '/sync/ping') { json(res, 200, { ok: true, name: 'GOMINI Cloud' }); return true; }
  if (url.pathname === '/sync' && req.method === 'POST') {
    const chunks = []; for await (const c of req) chunks.push(c);
    const b = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    const t = now();
    const out = changes(b.since || '0');
    const ids = apply(b.changes || {});
    if (ids.length) broadcast([...ids, 'settings']);
    json(res, 200, { now: t, changes: out, media: mediaList(), name: 'GOMINI Cloud' });
    return true;
  }
  if (url.pathname.startsWith('/sync/media/')) {
    const name = safeName(decodeURIComponent(url.pathname.slice('/sync/media/'.length)));
    const file = join(MEDIA_DIR, name);
    if (req.method === 'PUT') {
      const tmp = file + '.part';
      await pipeline(req, createWriteStream(tmp)); renameSync(tmp, file);
      broadcast([]); json(res, 200, { ok: true }); return true;
    }
    if (!existsSync(file)) { json(res, 404, { error: 'no file' }); return true; }
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': statSync(file).size, 'cache-control': 'no-store' });
    createReadStream(file).pipe(res); return true;
  }
  json(res, 404, { error: 'unknown' }); return true;
}
