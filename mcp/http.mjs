#!/usr/bin/env node
// GOMINI STUDIO remote MCP server (Streamable HTTP) — a custom connector for any MCP client in the cloud.
//
//   GOMINI_MCP_KEY=<long random key>  node mcp/http.mjs
//   connector URL:  https://<host>/mcp/<key>        (or  /mcp  + header  Authorization: Bearer <key>)
//
// Stateless: every request gets its own McpServer, so it survives restarts and scales to nothing.
// Talks to the studio app over HTTP (GOMINI_APP_URL, default http://127.0.0.1:4745). Only this port needs to be public.
import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

process.env.GOMINI_REMOTE ??= '1';
const { createServer } = await import('./tools.mjs');

const KEY = process.env.GOMINI_MCP_KEY || '';
if (KEY.length < 32) {
  console.error('GOMINI_MCP_KEY must be set and at least 32 characters. Generate one: openssl rand -hex 32');
  process.exit(1);
}
const PORT = Number(process.env.PORT || process.env.GOMINI_MCP_PORT || 8787);
const HOST = process.env.GOMINI_MCP_HOST || '0.0.0.0';
const digest = (s) => createHash('sha256').update(s).digest();
const KEY_HASH = digest(KEY);
const keyOk = (s) => !!s && timingSafeEqual(digest(s), KEY_HASH);

// crude brute-force guard: 20 bad keys per IP per 10 min → 429
const fails = new Map();
const ipOf = (req) => (req.headers['fly-client-ip'] || req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress || '').trim();
const blocked = (ip) => { const f = fails.get(ip); return f && f.n >= 20 && Date.now() - f.t < 600e3; };
const fail = (ip) => { const f = fails.get(ip); fails.set(ip, f && Date.now() - f.t < 600e3 ? { n: f.n + 1, t: f.t } : { n: 1, t: Date.now() }); };

const json = (res, code, obj, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
const rpcError = (res, code, message) => json(res, code, { jsonrpc: '2.0', error: { code: -32000, message }, id: null });

async function readBody(req) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 10e6) throw new Error('body too large'); chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : undefined;
}

// Optional web UI (cloud): GOMINI_UI=1 proxies everything that is not /mcp or /healthz to the studio app, behind the same key.
// Open https://<host>/?key=<key> once — it sets a cookie, then the UI works like the desktop app.
const UI = process.env.GOMINI_UI === '1';
const APP = new URL(process.env.GOMINI_APP_URL || 'http://127.0.0.1:4745');
const cookieKey = (req) => (req.headers.cookie || '').match(/(?:^|;\s*)gomini_key=([^;]+)/)?.[1];
function proxy(req, res) {
  const up = http.request({ host: APP.hostname, port: APP.port, path: req.url, method: req.method, headers: { ...req.headers, host: APP.host } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on('error', () => { if (!res.headersSent) json(res, 502, { error: 'studio app is starting, retry in a few seconds' }); else res.end(); });
  req.pipe(up);
}

const srv = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/healthz') return json(res, 200, { ok: true });

    const m = url.pathname.match(/^\/mcp(?:\/([^/]+))?\/?$/);
    if (!m && UI && url.pathname.startsWith('/sync')) {
      if (blocked(ipOf(req))) return json(res, 429, { error: 'too many attempts' });
      if (!keyOk(req.headers['x-gomini-key'])) { fail(ipOf(req)); return json(res, 401, { error: 'wrong code' }); }
      return proxy(req, res);
    }
    if (!m && UI) {
      const q = url.searchParams.get('key');
      if (keyOk(q)) { res.writeHead(302, { location: url.pathname, 'set-cookie': `gomini_key=${q}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax` }); return res.end(); }
      if (!keyOk(cookieKey(req))) { fail(ipOf(req)); return json(res, 401, { error: 'open this page once with ?key=<your key>' }); }
      return proxy(req, res);
    }
    if (!m) return json(res, 404, { error: 'not found' });

    const ip = ipOf(req);
    if (blocked(ip)) return json(res, 429, { error: 'too many attempts' });
    const bearer = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i)?.[1];
    if (!(keyOk(m[1] ? decodeURIComponent(m[1]) : '') || keyOk(bearer))) {
      fail(ip);
      return json(res, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' });
    }

    if (req.method !== 'POST') return rpcError(res, 405, 'Method not allowed (stateless server: use POST).');
    const body = await readBody(req);
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (e) {
    console.error('mcp error:', e.message);
    if (!res.headersSent) rpcError(res, e instanceof SyntaxError ? 400 : 500, e instanceof SyntaxError ? 'Invalid JSON' : 'Internal error');
  }
});

srv.listen(PORT, HOST, () => console.log(`GOMINI MCP (remote) → http://${HOST}:${PORT}/mcp/<key>  · app: ${process.env.GOMINI_APP_URL || 'http://127.0.0.1:4745'}`));
