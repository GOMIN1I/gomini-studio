// GOMINI STUDIO MCP server — lets Claude read and edit the local workspace.
// Talks to the running app over HTTP (starts it if needed), so every change shows up live in the UI.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { blocksToMarkdown, markdownToBlocks } from '../shared/markdown.mjs';
import { existsSync } from 'node:fs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.GOMINI_PORT || 4745);
const BASE = process.env.GOMINI_APP_URL || `http://127.0.0.1:${PORT}`;
// Public address used in links returned to the client (cloud: https://<host>); defaults to BASE.
const PUBLIC = (process.env.GOMINI_PUBLIC_URL || BASE).replace(/\/$/, '');
// Remote (cloud) mode: the app is already running next to us, never spawn it, no local-file tools.
export const REMOTE = process.env.GOMINI_REMOTE === '1';

async function up() {
  try { const r = await fetch(`${BASE}/api/health`); return r.ok; } catch { return false; }
}
const APP = ['/Applications/GOMINI Studio.app'].find((p) => existsSync(p));
async function ensureServer() {
  if (await up() || REMOTE) return;
  // Prefer the native Mac app (it serves the same API); fall back to the Node server.
  const child = APP && !process.env.GOMINI_DATA
    ? spawn('/usr/bin/open', ['-g', '-a', APP], { detached: true, stdio: 'ignore' })
    : spawn(process.execPath, [join(ROOT, 'server', 'index.mjs')], { cwd: ROOT, detached: true, stdio: 'ignore', env: { ...process.env } });
  child.unref();
  for (let i = 0; i < 80; i++) { await new Promise((r) => setTimeout(r, 150)); if (await up()) return; }
  throw new Error('GOMINI STUDIO did not start');
}
async function call(method, path, body) {
  await ensureServer();
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-client': 'claude' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

const text = (obj) => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) }] });
// the studio clock: the zone from Settings, or this computer's own
function clock(name) {
  const at = (timeZone) => { const f = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }); return { timezone: f.resolvedOptions().timeZone, now: f.format(new Date()).replace(' ', 'T') }; };
  try { return at(name || undefined); } catch { return at(undefined); }
}
const link = (id) => `${PUBLIC}/#/p/${id}`;

// readable props: ids -> names, relation ids -> titles
const relCache = new Map();
async function relTitles(dbId) {
  if (!relCache.has(dbId)) {
    const rows = await call('GET', `/api/db/${dbId}/rows`);
    relCache.set(dbId, Object.fromEntries(rows.map((r) => [r.id, r.title])));
  }
  return relCache.get(dbId);
}
async function readable(schema, props) {
  const out = {};
  for (const p of schema) {
    if (p.type === 'title') continue;
    let v = props?.[p.id];
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
    if (p.type === 'relation') { const t = await relTitles(p.db); v = v.map((id) => ({ id, title: t[id] || '?' })); }
    if (p.type === 'progress') v = `${v.done}/${v.total}`;
    if (p.type === 'files') v = v.map((f) => f.url);
    out[p.name] = v;
  }
  return out;
}
const schemaSummary = (schema) => schema.map((p) => {
  let s = `${p.name} (${p.type}${p.format ? ':' + p.format : ''})`;
  if (p.options?.length) s += ` [${p.options.map((o) => o.name).join(' | ')}]`;
  if (p.type === 'relation') s += ` → db "${p.db}"`;
  return s;
});

export function createServer() {
  const server = new McpServer({ name: 'gomini-studio', version: '1.0.0' }, {
    instructions: `GOMINI STUDIO is the user's personal local workspace (a Notion replacement) for content production: channels per platform and brand, a content pipeline, tasks, projects, finances, goals and an ideas vault. Start with studio_overview to learn page ids and database schemas. Pages are written in Markdown (headings, lists, "- [ ]" checklists, "> quote", "> [!emoji] callout", ">> toggle", code, "---", "![caption](url)" for image/video/audio, "::embed[url]" for YouTube/TikTok/Instagram/Telegram embeds, "::database[dbId viewId|propId=value]" for an inline database). Row properties are set by property NAME and option name; unknown select options are created automatically. Numbers on channels (Подписчики/Просмотры/Публикаций) and content (Просмотры/Лайки/Комменты/Репосты) are tracked as daily history automatically. The app UI updates live. Reply in the language the user writes in. TIME ZONE: the whole app shows one clock; studio_overview returns its zone and the current time there. Every time the user names ("at 3pm", "в 18:30") is on that clock. When you set a date property with a time (calendar events: Начало / Конец), write plain wall-clock time WITHOUT a zone suffix, e.g. 2026-12-12T15:00 (never add Z or an offset, never convert); all-day dates are YYYY-MM-DD. Work out "today", "tomorrow" and "now" on that clock too. Link pages as ${PUBLIC}/#/p/<id>.`,
  });

  server.registerTool('studio_overview', {
    description: 'Overview of the whole workspace: all pages (id, title, parent), hubs, and every database with its schema (property names, types, options) and row counts. Call this first.',
    inputSchema: {},
  }, async () => {
    const { pages, hubs } = await call('GET', '/api/tree');
    const dbs = [];
    for (const p of pages.filter((x) => x.kind === 'database')) {
      const d = await call('GET', `/api/db/${p.id}`);
      dbs.push({ id: p.id, title: p.title, icon: p.icon, rows: d.rows.length, properties: schemaSummary(d.schema), views: d.views.map((v) => `${v.id} (${v.type}: ${v.name})`) });
    }
    const { timezone } = await call('GET', '/api/settings');
    return text({
      app: PUBLIC, ...clock(timezone),
      pages: pages.filter((x) => x.kind !== 'database').map((p) => ({ id: p.id, title: p.title, icon: p.icon, parent: p.parent_id, special: p.special || undefined, hub: p.hub || undefined })),
      hubs: hubs.map((h) => h.id),
      databases: dbs,
    });
  });

  server.registerTool('search', {
    description: 'Full-text search across page titles, page content and row properties.',
    inputSchema: { query: z.string() },
  }, async ({ query }) => text((await call('GET', `/api/search?q=${encodeURIComponent(query)}`)).map((r) => ({ id: r.id, title: r.title, kind: r.kind, database: r.db_title || undefined, snippet: r.snippet }))));

  server.registerTool('read_page', {
    description: 'Read a page, a database row or a database. Returns title, icon, properties (by name) and the content as Markdown. For a database returns its schema and rows.',
    inputSchema: { id: z.string().describe('page / row / database id') },
  }, async ({ id }) => {
    const p = await call('GET', `/api/pages/${id}`);
    const out = { id: p.id, kind: p.kind, title: p.title, icon: p.icon, cover: p.cover, link: link(p.id), updated: p.updated_at };
    if (p.kind === 'database') {
      out.properties = schemaSummary(p.schema);
      out.views = p.views.map((v) => ({ id: v.id, name: v.name, type: v.type }));
      out.rows = await Promise.all(p.rows.slice(0, 100).map(async (r) => ({ id: r.id, title: r.title, ...(await readable(p.schema, r.props)) })));
    }
    if (p.kind === 'row') { out.database = { id: p.database.id, title: p.database.title }; out.properties = await readable(p.database.schema, p.props); }
    if (p.kind !== 'database') out.markdown = blocksToMarkdown(p.content);
    return text(out);
  });

  server.registerTool('create_page', {
    description: 'Create a regular page (optionally inside another page). Content is Markdown.',
    inputSchema: {
      title: z.string(), icon: z.string().optional().describe('emoji'), parent_id: z.string().optional(),
      markdown: z.string().optional(), cover: z.string().optional().describe('image/video url or a preset: grad:ink grad:red grad:paper grad:dawn grad:money grad:night grad:graphite grad:moss grad:indigo'),
      hub: z.boolean().optional().describe('show as a card in Navigate on the home page'),
    },
  }, async (a) => {
    const p = await call('POST', '/api/pages', { title: a.title, icon: a.icon || '📄', parent_id: a.parent_id || null, content: markdownToBlocks(a.markdown || ''), cover: a.cover || null, hub: !!a.hub });
    return text({ id: p.id, link: link(p.id) });
  });

  server.registerTool('update_page', {
    description: 'Edit any page or database row: title, icon, cover, hub flag, properties (by name, rows only) and/or content. Content mode "append" adds Markdown to the end; "replace" rewrites the whole page body.',
    inputSchema: {
      id: z.string(), title: z.string().optional(), icon: z.string().optional(), cover: z.string().nullable().optional(), hub: z.boolean().optional(),
      props: z.record(z.string(), z.any()).optional().describe('row properties by name, e.g. {"Stage":"Editing","Views":1200,"Done":true,"When":"2026-11-20"}. null clears.'),
      markdown: z.string().optional(), mode: z.enum(['append', 'replace']).optional(),
    },
  }, async ({ id, ...a }) => {
    const body = {};
    for (const k of ['title', 'icon', 'cover', 'hub', 'props']) if (a[k] !== undefined) body[k] = a[k];
    if (a.markdown) {
      const blocks = markdownToBlocks(a.markdown);
      body.content = (a.mode || 'append') === 'append' ? [...((await call('GET', `/api/pages/${id}`)).content || []), ...blocks] : blocks;
    }
    const p = await call('PATCH', `/api/pages/${id}`, body);
    relCache.clear();
    return text({ ok: true, id: p.id, title: p.title, link: link(p.id) });
  });

  server.registerTool('delete_page', {
    description: 'Move a page or row to the trash (recoverable in the app).',
    inputSchema: { id: z.string() },
  }, async ({ id }) => { await call('DELETE', `/api/pages/${id}`); return text({ ok: true, trashed: id }); });

  server.registerTool('query_database', {
    description: 'List rows of a database (by id or title, e.g. "content", "Tasks", "finance"), optionally filtered by property values (exact match by name) and text.',
    inputSchema: {
      database: z.string(), where: z.record(z.string(), z.any()).optional().describe('e.g. {"Stage":"Idea","Brand":"Personal"}'),
      text: z.string().optional(), limit: z.number().optional(),
    },
  }, async ({ database, where, text: q, limit = 50 }) => {
    const d = await call('GET', `/api/db/${encodeURIComponent(database)}`);
    let rows = await Promise.all(d.rows.map(async (r) => ({ id: r.id, title: r.title, icon: r.icon || undefined, ...(await readable(d.schema, r.props)) })));
    if (where) rows = rows.filter((r) => Object.entries(where).every(([k, v]) => {
      const val = r[k];
      if (Array.isArray(val)) return val.some((x) => (x?.title ?? x) === v || x?.id === v);
      return String(val ?? '') === String(v ?? '');
    }));
    if (q) rows = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q.toLowerCase()));
    return text({ database: { id: d.id, title: d.title }, total: rows.length, rows: rows.slice(0, limit) });
  });

  server.registerTool('add_row', {
    description: 'Add a row to a database: a task, content idea, finance operation, channel, goal, project, vault item… Properties by name. Relations accept row ids.',
    inputSchema: {
      database: z.string().describe('id or title: channels, content, tasks, projects, finance, goals, vault'),
      title: z.string(), icon: z.string().optional(), props: z.record(z.string(), z.any()).optional(), markdown: z.string().optional(), cover: z.string().optional(),
    },
  }, async (a) => {
    const p = await call('POST', '/api/pages', { db_id: a.database, title: a.title, icon: a.icon || null, props: a.props || {}, content: markdownToBlocks(a.markdown || ''), cover: a.cover || null });
    relCache.clear();
    return text({ id: p.id, link: link(p.id), props: p.props });
  });

  server.registerTool('create_database', {
    description: 'Create a new database page with custom properties. Types: text, number, select, multi_select, date, checkbox, url, files, relation (needs relation_db).',
    inputSchema: {
      title: z.string(), icon: z.string().optional(), parent_id: z.string().optional(),
      properties: z.array(z.object({ name: z.string(), type: z.string(), options: z.array(z.string()).optional(), relation_db: z.string().optional(), format: z.string().optional() })),
    },
  }, async (a) => {
    const colors = ['gray', 'blue', 'green', 'yellow', 'orange', 'red', 'purple', 'pink', 'brown'];
    const schema = [{ id: 'title', name: 'Name', type: 'title' }, ...a.properties.map((p, i) => ({
      id: `p${i}${Math.random().toString(36).slice(2, 6)}`, name: p.name, type: p.type, format: p.format,
      ...(p.options ? { options: p.options.map((o, j) => ({ id: o, name: o, color: colors[j % colors.length] })) } : (p.type === 'select' || p.type === 'multi_select') ? { options: [] } : {}),
      ...(p.relation_db ? { db: p.relation_db } : {}),
    }))];
    const views = [{ id: 'table', name: 'Table', type: 'table' }];
    const firstSelect = schema.find((p) => p.type === 'select');
    if (firstSelect) views.push({ id: 'board', name: 'Board', type: 'board', groupBy: firstSelect.id });
    const d = await call('POST', '/api/pages', { kind: 'database', title: a.title, icon: a.icon || '🗂️', parent_id: a.parent_id || 'system', schema, views });
    return text({ id: d.id, link: link(d.id) });
  });

  server.registerTool('add_property', {
    description: 'Add a property (column) to an existing database.',
    inputSchema: { database: z.string(), name: z.string(), type: z.string(), options: z.array(z.string()).optional(), relation_db: z.string().optional(), format: z.string().optional() },
  }, async (a) => {
    const p = await call('POST', `/api/db/${encodeURIComponent(a.database)}/props`, { name: a.name, type: a.type, options: a.options, db: a.relation_db, format: a.format });
    return text({ ok: true, property: p });
  });

  server.registerTool('stats_summary', {
    description: 'Audience and content statistics: totals, per-channel followers with 7/30-day growth, followers by platform and brand, publishing rhythm, pipeline counts, top content, last sync log.',
    inputSchema: {},
  }, async () => {
    const s = await call('GET', '/api/dashboard/studio?days=30');
    return text({
      totals: s.totals, lastSync: s.lastSync, youtubeKey: s.hasYoutubeKey,
      channels: s.channels.map((c) => ({ id: c.id, title: c.title, platform: c.platform, followers: c.followers, d7: c.d7, d30: c.d30, views: c.views, url: c.url || undefined })),
      byPlatform: s.byPlatform, byBrand: s.byBrand, pipeline: s.stages, weeks: s.weeks.map((w) => `${w.from}..${w.to}: ${w.count}`),
      top: s.top, upcoming: s.upcoming, followersLast30: s.followersSeries.filter((p) => p.value != null),
      syncErrors: s.lastSyncLog.filter((l) => !l.ok),
    });
  });

  server.registerTool('log_stats', {
    description: 'Record current numbers for a channel or a content item (by id or exact title). Saves today\'s value into history. Channel fields: followers, views, posts. Content fields: views, likes, comments, shares.',
    inputSchema: {
      target: z.string().describe('row id or exact title, e.g. "My TikTok"'),
      followers: z.number().optional(), views: z.number().optional(), posts: z.number().optional(), likes: z.number().optional(), comments: z.number().optional(), shares: z.number().optional(),
    },
  }, async ({ target, ...nums }) => {
    let id = target;
    try { await call('GET', `/api/pages/${target}`); } catch {
      const hits = await call('GET', `/api/search?q=${encodeURIComponent(target)}`);
      const hit = hits.find((h) => h.title === target) || hits.find((h) => h.kind === 'row');
      if (!hit) throw new Error(`not found: ${target}`);
      id = hit.id;
    }
    const props = Object.fromEntries(Object.entries(nums).filter(([, v]) => v != null));
    await call('PATCH', `/api/pages/${id}`, { props });
    return text({ ok: true, id, saved: props });
  });

  server.registerTool('sync_stats', {
    description: 'Pull fresh public stats now: YouTube (needs API key in settings), Telegram channels and TikTok profiles by their URLs in the channels database, plus views of content rows with YouTube/Telegram/TikTok links.',
    inputSchema: {},
  }, async () => text(await call('POST', '/api/sync')));

  server.registerTool('money_summary', {
    description: 'Finance overview for a month (YYYY-MM, default current): income, expenses, net, all-time balance, by category and brand, 12-month history, recurring payments, recent operations.',
    inputSchema: { month: z.string().optional() },
  }, async ({ month }) => text(await call('GET', `/api/dashboard/money${month ? `?month=${month}` : ''}`)));

  if (!REMOTE) {
  server.registerTool('add_media', {
    description: 'Copy a local image/video/audio file into the studio media library. Optionally append it to a page so it plays inline, or set it as the page cover.',
    inputSchema: { path: z.string().describe('absolute path on this Mac'), page_id: z.string().optional(), caption: z.string().optional(), as_cover: z.boolean().optional() },
  }, async ({ path, page_id, caption, as_cover }) => {
    const r = await call('POST', '/api/import-file', { path });
    if (page_id) {
      if (as_cover) await call('PATCH', `/api/pages/${page_id}`, { cover: r.url });
      else {
        const cur = (await call('GET', `/api/pages/${page_id}`)).content || [];
        await call('PATCH', `/api/pages/${page_id}`, { content: [...cur, ...markdownToBlocks(`![${caption || r.name}](${r.url})`)] });
      }
    }
    return text({ url: r.url, page: page_id ? link(page_id) : undefined });
  });

  }

  server.registerTool('settings', {
    description: 'Read or change app settings: focus (the "Now" text on the home page), ownerName, currency, startedAt (YYYY-MM-DD), syncHours, youtubeApiKey, timezone (IANA name such as Europe/Lisbon; empty = same as the device).',
    inputSchema: { set: z.record(z.string(), z.any()).optional() },
  }, async ({ set }) => {
    if (set) await call('PATCH', '/api/settings', set);
    const s = await call('GET', '/api/settings');
    delete s.lastSyncLog;
    return text(s);
  });


  return server;
}
