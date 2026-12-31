import http from 'node:http';
import { createReadStream, existsSync, statSync, createWriteStream, unlinkSync, copyFileSync } from 'node:fs';
import { join, extname, normalize, basename } from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  ROOT, MEDIA_DIR, getPage, tree, hubs, createPage, updatePage, trashPage, restorePage, deleteForever, trashList, search,
  getDb, setDb, rows, fullDatabase, findDb, getSettings, setSettings, logMetric, metricsFor, newId, special,
} from './db.mjs';
import { seedIfEmpty } from './seed.mjs';
import { systemLang, words } from './lang.mjs';
import { studio, money } from './dashboards.mjs';
import { syncAll } from './sync.mjs';
import { handleSync } from './devsync.mjs';
import { markdownToBlocks, blocksToMarkdown } from '../shared/markdown.mjs';

export const PORT = Number(process.env.GOMINI_PORT || 4745);
const DIST = join(ROOT, 'web', 'dist');

seedIfEmpty();

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
  '.heic': 'image/heic', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.aac': 'audio/aac', '.flac': 'audio/flac',
  '.pdf': 'application/pdf', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
};

// ---------- live updates (SSE) ----------
const clients = new Set();
function broadcast(ids = [], origin = null, kind = 'change') {
  const msg = `data: ${JSON.stringify({ kind, ids, origin, at: Date.now() })}\n\n`;
  for (const res of clients) res.write(msg);
}

// ---------- helpers ----------
const send = (res, code, body, headers = {}) => {
  const data = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(code, { 'content-type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(data);
};
async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function serveFile(req, res, file, cache = 'no-cache') {
  const st = statSync(file);
  const type = MIME[extname(file).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range;
  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    let start = m[1] ? Number(m[1]) : 0;
    let end = m[2] ? Number(m[2]) : st.size - 1;
    if (!m[1] && m[2]) { start = st.size - Number(m[2]); end = st.size - 1; }
    if (start >= st.size) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
    res.writeHead(206, { 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${st.size}`, 'accept-ranges': 'bytes', 'cache-control': cache });
    return createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'content-type': type, 'content-length': st.size, 'accept-ranges': 'bytes', 'cache-control': cache });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

const safeName = (name) => basename(String(name || 'file')).replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(-80) || 'file';

function pageResponse(id) {
  const page = getPage(id);
  if (!page) return null;
  if (page.kind === 'database') return { ...page, ...getDb(id), rows: rows(id) };
  if (page.kind === 'row') return { ...page, database: { ...getPage(page.db_id, false), ...getDb(page.db_id) } };
  return page;
}

const W = (s) => { const v = getSettings(); return words(v.lang || v.seedLang || systemLang())(s); };

function resolveRowProps(dbId, props = {}) {
  // Accept property names or ids, and option names, from Claude / API callers
  const meta = getDb(dbId);
  if (!meta) return props;
  const out = {};
  for (const [k, v] of Object.entries(props)) {
    const prop = meta.schema.find((p) => p.id === k) || meta.schema.find((p) => p.name.toLowerCase() === String(k).toLowerCase());
    if (!prop || prop.type === 'title') continue;
    out[prop.id] = v;
    if ((prop.type === 'select' || prop.type === 'multi_select') && v != null && v !== '') {
      const vals = Array.isArray(v) ? v : [v];
      let changed = false;
      for (const val of vals) {
        if (!prop.options.some((o) => o.name === val)) {
          const colors = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
          prop.options.push({ id: String(val), name: String(val), color: colors[prop.options.length % colors.length] });
          changed = true;
        }
      }
      if (changed) setDb(dbId, { schema: meta.schema });
    }
    if (prop.type === 'number' && v !== null && v !== '') out[prop.id] = Number(v);
    if (prop.type === 'relation' && v != null && !Array.isArray(v)) out[prop.id] = [v];
  }
  return out;
}

// ---------- routes ----------
async function api(req, res, url) {
  const origin = req.headers['x-client'] || null;
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // drop "api"
  const [a, b, c] = parts;
  const M = req.method;

  if (a === 'health') return send(res, 200, { ok: true, name: 'GOMINI Studio', engine: 'node' });
  if (a === 'device') return send(res, 200, { platform: 'node', mcpPath: join(DIST, 'mcp', 'gomini-mcp.mjs') });

  if (a === 'events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write('retry: 1500\n\n');
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clients.delete(res); clearInterval(ping); });
    return;
  }

  if (a === 'tree' && M === 'GET') return send(res, 200, { pages: tree(), hubs: hubs() });
  if (a === 'search') return send(res, 200, search(url.searchParams.get('q') || ''));
  if (a === 'trash' && M === 'GET') return send(res, 200, trashList());

  if (a === 'pages') {
    if (!b && M === 'POST') {
      const body = await readJson(req);
      if (body.markdown && !body.content) body.content = markdownToBlocks(body.markdown);
      if (body.db_id) {
        body.db_id = findDb(body.db_id) || body.db_id;
        body.kind = 'row';
        body.props = resolveRowProps(body.db_id, body.props);
      }
      if (body.parent_id === 'root') body.parent_id = null;
      const page = createPage(body);
      if (body.kind === 'database') {
        setDb(page.id, {
          schema: body.schema || [{ id: 'title', name: W('Название'), type: 'title' }, { id: 'tags', name: W('Теги'), type: 'multi_select', options: [] }],
          views: body.views || [{ id: 'table', name: W('Таблица'), type: 'table' }],
        });
      }
      broadcast([page.id, page.parent_id, page.db_id].filter(Boolean), origin);
      return send(res, 200, pageResponse(page.id));
    }
    if (b && M === 'GET') {
      const p = pageResponse(b);
      if (!p) return send(res, 404, { error: 'not found' });
      if (url.searchParams.get('format') === 'markdown') p.markdown = blocksToMarkdown(p.content);
      return send(res, 200, p);
    }
    if (b && c === 'restore' && M === 'POST') { const ids = restorePage(b); broadcast(ids, origin); return send(res, 200, { ok: true }); }
    if (b && c === 'duplicate' && M === 'POST') {
      const p = getPage(b);
      const copy = createPage({ ...p, id: undefined, title: W('{0} (копия)').replace('{0}', p.title), sort: p.sort + 0.01, hub: false, special: null });
      if (p.kind === 'database') setDb(copy.id, getDb(b));
      broadcast([copy.id], origin);
      return send(res, 200, copy);
    }
    if (b && M === 'PATCH') {
      const body = await readJson(req);
      const cur = getPage(b, false);
      if (!cur) return send(res, 404, { error: 'not found' });
      if (body.markdown) {
        const blocks = markdownToBlocks(body.markdown);
        body.content = body.mode === 'append' ? [...(getPage(b).content || []), ...blocks] : blocks;
      }
      if (body.props && cur.db_id) body.props = resolveRowProps(cur.db_id, body.props);
      const page = updatePage(b, body);
      broadcast([b, page.parent_id, page.db_id].filter(Boolean), origin);
      return send(res, 200, pageResponse(b));
    }
    if (b && M === 'DELETE') {
      const ids = url.searchParams.get('hard') ? deleteForever(b) : trashPage(b);
      broadcast(ids, origin);
      return send(res, 200, { ok: true, ids });
    }
  }

  if (a === 'db' && b) {
    const id = findDb(b);
    if (!id) return send(res, 404, { error: 'database not found' });
    if (!c && M === 'GET') return send(res, 200, fullDatabase(id));
    if (!c && M === 'PATCH') {
      const body = await readJson(req);
      const out = setDb(id, body);
      broadcast([id], origin);
      return send(res, 200, out);
    }
    if (c === 'rows' && M === 'GET') return send(res, 200, rows(id));
    if (c === 'props' && M === 'POST') {
      const body = await readJson(req);
      const meta = getDb(id);
      const prop = { id: body.id || newId().slice(0, 8), name: body.name || W('Свойство'), type: body.type || 'text', ...body };
      if ((prop.type === 'select' || prop.type === 'multi_select') && !prop.options) prop.options = [];
      if (prop.options) prop.options = prop.options.map((o, i) => typeof o === 'string' ? { id: o, name: o, color: ['gray', 'blue', 'green', 'yellow', 'orange', 'red', 'purple', 'pink', 'brown'][i % 9] } : o);
      meta.schema.push(prop);
      setDb(id, { schema: meta.schema });
      broadcast([id], origin);
      return send(res, 200, prop);
    }
  }

  if (a === 'upload' && M === 'POST') {
    const name = safeName(decodeURIComponent(req.headers['x-filename'] || 'file'));
    const file = `${newId().slice(0, 10)}-${name}`;
    await pipeline(req, createWriteStream(join(MEDIA_DIR, file)));
    return send(res, 200, { url: `/media/${file}`, name, size: statSync(join(MEDIA_DIR, file)).size });
  }
  if (a === 'import-file' && M === 'POST') {
    // local file path -> media library (used by the MCP server)
    const { path } = await readJson(req);
    if (!path || !existsSync(path)) return send(res, 400, { error: 'file not found' });
    const name = safeName(path);
    const file = `${newId().slice(0, 10)}-${name}`;
    copyFileSync(path, join(MEDIA_DIR, file));
    return send(res, 200, { url: `/media/${file}`, name });
  }

  if (a === 'settings') {
    if (M === 'GET') { const s = getSettings(); return send(res, 200, { ...s, youtubeApiKey: s.youtubeApiKey ? '••••' + String(s.youtubeApiKey).slice(-4) : '' }); }
    if (M === 'PATCH') {
      const body = await readJson(req);
      if (body.youtubeApiKey && body.youtubeApiKey.startsWith('••••')) delete body.youtubeApiKey;
      setSettings(body);
      broadcast(['settings'], origin);
      return send(res, 200, { ok: true });
    }
  }

  if (a === 'dashboard') {
    if (b === 'studio') return send(res, 200, studio(Number(url.searchParams.get('days')) || 90));
    if (b === 'money') return send(res, 200, money(url.searchParams.get('month')));
  }

  if (a === 'metrics') {
    if (M === 'GET') return send(res, 200, metricsFor((url.searchParams.get('ids') || '').split(',').filter(Boolean), url.searchParams.get('key') || 'followers'));
    if (M === 'POST') {
      const { entity_id, key, value, date } = await readJson(req);
      logMetric(entity_id, key, value, date);
      broadcast([entity_id], origin);
      return send(res, 200, { ok: true });
    }
  }

  if (a === 'sync' && M === 'POST') {
    const result = await syncAll(() => broadcast(['channels', 'content'], null));
    return send(res, 200, result);
  }

  if (a === 'special' && b) return send(res, 200, { id: special(b) });

  return send(res, 404, { error: 'unknown route' });
}

const localOrigin = (o) => { if (!o) return true; try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(o).hostname); } catch { return false; } };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    // another website open in the browser must not be able to write to the studio
    if (!localOrigin(req.headers.origin)) return send(res, 403, { error: 'forbidden origin' });
    if (url.pathname.startsWith('/sync') && await handleSync(req, res, url, (ids) => broadcast(ids, 'sync'))) return;
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname.startsWith('/media/')) {
      const file = normalize(join(MEDIA_DIR, decodeURIComponent(url.pathname.slice(7))));
      if (!file.startsWith(MEDIA_DIR) || !existsSync(file)) return send(res, 404, 'not found');
      return serveFile(req, res, file, 'public, max-age=31536000, immutable');
    }
    let file = normalize(join(DIST, decodeURIComponent(url.pathname)));
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
    if (!existsSync(file)) return send(res, 503, 'The interface is not built yet: run npm run build');
    return serveFile(req, res, file, file.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: e.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`GOMINI STUDIO → http://127.0.0.1:${PORT}`);
});

// periodic stats sync
const SYNC_EVERY = () => (Number(getSettings().syncHours) || 6) * 3600e3;
function maybeSync() {
  const last = getSettings().lastSync;
  if (!last || Date.now() - new Date(last).getTime() > SYNC_EVERY()) {
    syncAll(() => broadcast(['channels', 'content'], null)).catch((e) => console.error('sync', e));
  }
}
setTimeout(maybeSync, 5000);
setInterval(maybeSync, 30 * 60e3);
