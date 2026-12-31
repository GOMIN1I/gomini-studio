import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { plainText } from '../shared/markdown.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.GOMINI_DATA || join(ROOT, 'data');
export const MEDIA_DIR = join(DATA_DIR, 'media');
mkdirSync(MEDIA_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, 'studio.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS pages (
  id TEXT PRIMARY KEY,
  parent_id TEXT,
  kind TEXT NOT NULL DEFAULT 'page',
  db_id TEXT,
  title TEXT NOT NULL DEFAULT '',
  icon TEXT,
  cover TEXT,
  props TEXT NOT NULL DEFAULT '{}',
  content TEXT NOT NULL DEFAULT '[]',
  text TEXT NOT NULL DEFAULT '',
  special TEXT,
  hub INTEGER NOT NULL DEFAULT 0,
  sort REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  trashed_at TEXT
);
CREATE INDEX IF NOT EXISTS pages_parent ON pages(parent_id);
CREATE INDEX IF NOT EXISTS pages_db ON pages(db_id);
CREATE TABLE IF NOT EXISTS databases (
  id TEXT PRIMARY KEY,
  schema TEXT NOT NULL DEFAULT '[]',
  views TEXT NOT NULL DEFAULT '[]',
  settings TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS metrics (
  entity_id TEXT NOT NULL,
  date TEXT NOT NULL,
  key TEXT NOT NULL,
  value REAL,
  PRIMARY KEY (entity_id, date, key)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS tombstones (id TEXT PRIMARY KEY, at TEXT NOT NULL);
`);
// sync columns (added later; safe to run every start)
for (const [t, c] of [['databases', 'updated_at'], ['metrics', 'updated_at'], ['settings', 'updated_at']]) {
  const cols = db.prepare(`PRAGMA table_info(${t})`).all().map((r) => r.name);
  if (!cols.includes(c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z'`);
}

export const now = () => new Date().toISOString();
// "today" on the studio clock: the zone from Settings, or this computer's own
export const today = () => {
  const day = (timeZone) => new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  try { return day(getSettings().timezone || undefined); } catch { return day(undefined); }
};
export const newId = () => randomUUID().replace(/-/g, '').slice(0, 16);
const J = (s, d) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };

// ---------- settings ----------
export function getSettings() {
  const out = { currency: '₽', ownerName: '', syncHours: 6 };
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = J(r.value, r.value);
  return out;
}
export function setSettings(patch) {
  const st = db.prepare('INSERT INTO settings(key, value, updated_at) VALUES(?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at');
  const t = now();
  for (const [k, v] of Object.entries(patch)) st.run(k, JSON.stringify(v), t);
  return getSettings();
}

// ---------- pages ----------
function rowToPage(r, full = true) {
  if (!r) return null;
  const p = {
    id: r.id, parent_id: r.parent_id, kind: r.kind, db_id: r.db_id, title: r.title, icon: r.icon, cover: r.cover,
    props: J(r.props, {}), special: r.special, hub: !!r.hub, sort: r.sort,
    created_at: r.created_at, updated_at: r.updated_at, trashed_at: r.trashed_at,
  };
  if (full) p.content = J(r.content, []);
  return p;
}

export function getPage(id, full = true) {
  return rowToPage(db.prepare('SELECT * FROM pages WHERE id = ?').get(id), full);
}

export function tree() {
  return db.prepare(`SELECT id, parent_id, kind, title, icon, cover, special, hub, sort, props, updated_at FROM pages
    WHERE kind != 'row' AND trashed_at IS NULL ORDER BY sort, created_at`).all().map((r) => rowToPage(r, false));
}

export function hubs() {
  return db.prepare(`SELECT id, parent_id, kind, title, icon, cover, special, hub, sort, props, updated_at FROM pages
    WHERE hub = 1 AND trashed_at IS NULL ORDER BY sort`).all().map((r) => rowToPage(r, false));
}

export function createPage({ id, parent_id = null, kind = 'page', db_id = null, title = '', icon = null, cover = null, props = {}, content = [], special = null, hub = false, sort }) {
  id = id || newId();
  if (sort == null) {
    const q = db_id
      ? db.prepare('SELECT MAX(sort) m FROM pages WHERE db_id = ?').get(db_id)
      : db.prepare('SELECT MAX(sort) m FROM pages WHERE parent_id IS ? AND kind != \'row\'').get(parent_id);
    sort = (q?.m ?? 0) + 1;
  }
  const t = now();
  db.prepare(`INSERT INTO pages(id, parent_id, kind, db_id, title, icon, cover, props, content, text, special, hub, sort, created_at, updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, parent_id, kind, db_id, title, icon, cover, JSON.stringify(props), JSON.stringify(content), plainText(content), special, hub ? 1 : 0, sort, t, t);
  if (kind === 'database') db.prepare('INSERT OR IGNORE INTO databases(id, updated_at) VALUES(?, ?)').run(id, t);
  if (db_id) trackMetrics(db_id, id, props);
  return getPage(id);
}

export function updatePage(id, patch) {
  const cur = getPage(id);
  if (!cur) return null;
  const sets = [];
  const vals = [];
  for (const k of ['title', 'icon', 'cover', 'parent_id', 'sort', 'special']) {
    if (k in patch) { sets.push(`${k} = ?`); vals.push(patch[k]); }
  }
  if ('hub' in patch) { sets.push('hub = ?'); vals.push(patch.hub ? 1 : 0); }
  if (patch.props) {
    const props = { ...cur.props, ...patch.props };
    for (const [k, v] of Object.entries(patch.props)) if (v === null) delete props[k];
    sets.push('props = ?'); vals.push(JSON.stringify(props));
    if (cur.db_id) trackMetrics(cur.db_id, id, patch.props);
  }
  if (patch.content) {
    sets.push('content = ?', 'text = ?');
    vals.push(JSON.stringify(patch.content), plainText(patch.content));
  }
  if (!sets.length) return cur;
  sets.push('updated_at = ?'); vals.push(now());
  db.prepare(`UPDATE pages SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
  return getPage(id);
}

function descendants(id) {
  const ids = [id];
  for (let i = 0; i < ids.length; i++) {
    for (const r of db.prepare('SELECT id FROM pages WHERE parent_id = ? OR db_id = ?').all(ids[i], ids[i])) ids.push(r.id);
  }
  return ids;
}

export function trashPage(id) {
  const t = now();
  const ids = descendants(id);
  const st = db.prepare('UPDATE pages SET trashed_at = ?, updated_at = ? WHERE id = ? AND trashed_at IS NULL');
  for (const i of ids) st.run(i === id ? t : t + '#', t, i);
  return ids;
}

export function restorePage(id) {
  const p = getPage(id, false);
  if (!p) return [];
  const ids = descendants(id);
  const st = db.prepare('UPDATE pages SET trashed_at = NULL, updated_at = ? WHERE id = ?');
  const t = now();
  for (const i of ids) st.run(t, i);
  return ids;
}

export function deleteForever(id) {
  const ids = descendants(id);
  for (const i of ids) {
    db.prepare('DELETE FROM pages WHERE id = ?').run(i);
    db.prepare('DELETE FROM databases WHERE id = ?').run(i);
    db.prepare('DELETE FROM metrics WHERE entity_id = ?').run(i);
    db.prepare('INSERT OR REPLACE INTO tombstones(id, at) VALUES(?, ?)').run(i, now());
  }
  return ids;
}

export function trashList() {
  return db.prepare(`SELECT id, parent_id, kind, db_id, title, icon, trashed_at FROM pages
    WHERE trashed_at IS NOT NULL AND trashed_at NOT LIKE '%#' ORDER BY trashed_at DESC`).all();
}

export function search(q, limit = 30) {
  const like = `%${q}%`;
  return db.prepare(`SELECT p.id, p.kind, p.db_id, p.title, p.icon, p.parent_id, d.title AS db_title,
      substr(p.text, max(1, instr(lower(p.text), lower(?)) - 40), 120) AS snippet
    FROM pages p LEFT JOIN pages d ON d.id = p.db_id
    WHERE p.trashed_at IS NULL AND (p.title LIKE ? OR p.text LIKE ? OR p.props LIKE ?)
    ORDER BY (p.title LIKE ?) DESC, p.updated_at DESC LIMIT ?`).all(q, like, like, like, like, limit);
}

// ---------- databases ----------
export function getDb(id) {
  const r = db.prepare('SELECT * FROM databases WHERE id = ?').get(id);
  if (!r) return null;
  return { id: r.id, schema: J(r.schema, []), views: J(r.views, []), settings: J(r.settings, {}) };
}

export function setDb(id, { schema, views, settings }) {
  const cur = getDb(id);
  if (!cur) return null;
  db.prepare('UPDATE databases SET schema = ?, views = ?, settings = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(schema ?? cur.schema), JSON.stringify(views ?? cur.views), JSON.stringify(settings ?? cur.settings), now(), id);
  db.prepare('UPDATE pages SET updated_at = ? WHERE id = ?').run(now(), id);
  return getDb(id);
}

export function rows(dbId) {
  const list = db.prepare(`SELECT id, parent_id, kind, db_id, title, icon, cover, props, sort, created_at, updated_at, substr(text, 1, 160) AS text
    FROM pages WHERE db_id = ? AND trashed_at IS NULL ORDER BY sort, created_at`).all(dbId)
    .map((r) => ({ ...rowToPage(r, false), excerpt: r.text }));
  const meta = getDb(dbId);
  for (const prop of meta?.schema || []) {
    if (prop.type !== 'progress' || !prop.db) continue;
    const other = db.prepare('SELECT props FROM pages WHERE db_id = ? AND trashed_at IS NULL').all(prop.db).map((r) => J(r.props, {}));
    for (const row of list) {
      const linked = other.filter((o) => (o[prop.rel] || []).includes(row.id));
      const done = linked.filter((o) => !!o[prop.done]).length;
      row.props[prop.id] = { done, total: linked.length };
    }
  }
  return list;
}

export function fullDatabase(id) {
  const page = getPage(id);
  if (!page || page.kind !== 'database') return null;
  return { ...page, ...getDb(id), rows: rows(id) };
}

// Find a database by id or (case-insensitive) title
export function findDb(ref) {
  if (!ref) return null;
  const byId = db.prepare("SELECT id FROM pages WHERE id = ? AND kind = 'database'").get(ref);
  if (byId) return byId.id;
  const byTitle = db.prepare("SELECT id FROM pages WHERE kind = 'database' AND trashed_at IS NULL AND lower(title) = lower(?)").get(ref);
  return byTitle?.id || null;
}

// ---------- metrics (stats history) ----------
function trackMetrics(dbId, rowId, props) {
  const meta = getDb(dbId);
  const track = meta?.settings?.track || [];
  const date = today();
  const st = db.prepare('INSERT INTO metrics(entity_id, date, key, value, updated_at) VALUES(?,?,?,?,?) ON CONFLICT(entity_id, date, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at');
  const t = now();
  for (const key of track) {
    const v = props[key];
    if (v === undefined || v === null || v === '') continue;
    const num = Number(v);
    if (Number.isFinite(num)) st.run(rowId, date, key, num, t);
  }
}

export function logMetric(entity_id, key, value, date = today()) {
  db.prepare('INSERT INTO metrics(entity_id, date, key, value, updated_at) VALUES(?,?,?,?,?) ON CONFLICT(entity_id, date, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(entity_id, date, key, Number(value), now());
}

export function metricsFor(entityIds, key, from = '0000') {
  if (!entityIds.length) return [];
  const qs = entityIds.map(() => '?').join(',');
  return db.prepare(`SELECT entity_id, date, key, value FROM metrics WHERE entity_id IN (${qs}) AND key = ? AND date >= ? ORDER BY date`)
    .all(...entityIds, key, from);
}

export function special(name) {
  return db.prepare('SELECT id FROM pages WHERE special = ? AND trashed_at IS NULL').get(name)?.id || null;
}
