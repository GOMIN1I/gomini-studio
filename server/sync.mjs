// Pulls public stats for channels and published content.
// YouTube: official Data API (free key in Settings). Telegram: public t.me pages. TikTok: public profile page (best effort).
// Instagram has no free public API — those numbers are entered by hand or by Claude.
import { rows, updatePage, getSettings, setSettings, now } from './db.mjs';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

async function get(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' }, signal: ctrl.signal, ...opts });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r;
  } finally { clearTimeout(t); }
}

const parseCount = (s) => {
  if (!s) return null;
  const m = String(s).replace(/\s/g, '').replace(',', '.').match(/([\d.]+)([KMB])?/i);
  if (!m) return null;
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase()] || 1;
  return Math.round(parseFloat(m[1]) * mult);
};

// ---------- YouTube ----------
function ytChannelRef(url) {
  if (!url) return null;
  let m;
  if ((m = url.match(/youtube\.com\/channel\/(UC[\w-]+)/))) return { id: m[1] };
  if ((m = url.match(/youtube\.com\/@([\w.-]+)/))) return { handle: m[1] };
  if ((m = url.match(/^@([\w.-]+)$/))) return { handle: m[1] };
  return null;
}
function ytVideoId(url) {
  const m = url?.match(/(?:youtu\.be\/|v=|shorts\/|embed\/|live\/)([\w-]{11})/);
  return m?.[1] || null;
}
async function ytChannel(ref, key) {
  const q = ref.id ? `id=${ref.id}` : `forHandle=${encodeURIComponent('@' + ref.handle)}`;
  const j = await (await get(`https://www.googleapis.com/youtube/v3/channels?part=statistics&${q}&key=${key}`)).json();
  const s = j.items?.[0]?.statistics;
  if (!s) throw new Error('канал не найден');
  return { followers: Number(s.subscriberCount), views: Number(s.viewCount), posts: Number(s.videoCount) };
}
async function ytVideos(ids, key) {
  const out = {};
  for (let i = 0; i < ids.length; i += 50) {
    const j = await (await get(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids.slice(i, i + 50).join(',')}&key=${key}`)).json();
    for (const it of j.items || []) {
      out[it.id] = { views: Number(it.statistics.viewCount || 0), likes: Number(it.statistics.likeCount || 0), comments: Number(it.statistics.commentCount || 0) };
    }
  }
  return out;
}

// ---------- Telegram ----------
function tgName(url) {
  const m = url?.match(/(?:t\.me|telegram\.me)\/(?:s\/)?([\w]{4,})/);
  return m?.[1] || (url?.match(/^@([\w]{4,})$/)?.[1]) || null;
}
async function tgChannel(name) {
  const html = await (await get(`https://t.me/s/${name}`)).text();
  const out = {};
  for (const m of html.matchAll(/<span class="counter_value">([^<]+)<\/span>\s*<span class="counter_type">([^<]+)<\/span>/g)) {
    const type = m[2].toLowerCase();
    if (type.startsWith('subscriber')) out.followers = parseCount(m[1]);
  }
  if (out.followers == null) {
    const m = html.match(/tgme_page_extra">([\d\s.,KM]+)\s*(subscribers|members)/i);
    if (m) out.followers = parseCount(m[1]);
  }
  if (out.followers == null) throw new Error('не удалось прочитать t.me');
  return out;
}
async function tgPost(url) {
  const m = url.match(/t\.me\/([\w]{4,})\/(\d+)/);
  if (!m) return null;
  const html = await (await get(`https://t.me/${m[1]}/${m[2]}?embed=1`)).text();
  const v = html.match(/tgme_widget_message_views">([^<]+)</);
  return v ? { views: parseCount(v[1]) } : null;
}

// ---------- TikTok (best effort) ----------
function ttName(url) {
  return url?.match(/tiktok\.com\/@([\w.-]+)/)?.[1] || null;
}
async function ttProfile(name) {
  const html = await (await get(`https://www.tiktok.com/@${name}`)).text();
  const f = html.match(/"followerCount":(\d+)/);
  if (!f) throw new Error('TikTok не отдал статистику (попробуй позже)');
  const h = html.match(/"heartCount":(\d+)/);
  const v = html.match(/"videoCount":(\d+)/);
  return { followers: Number(f[1]), posts: v ? Number(v[1]) : undefined, likes: h ? Number(h[1]) : undefined };
}
async function ttVideo(url) {
  const html = await (await get(url)).text();
  const p = html.match(/"playCount":(\d+)/);
  if (!p) return null;
  const d = (k) => Number(html.match(new RegExp(`"${k}":(\\d+)`))?.[1] || 0);
  return { views: Number(p[1]), likes: d('diggCount'), comments: d('commentCount'), shares: d('shareCount') };
}

// ---------- run ----------
let running = null;
export function syncAll(onChange) {
  if (!running) running = doSync(onChange).finally(() => { running = null; });
  return running;
}

async function doSync(onChange) {
  const settings = getSettings();
  const key = settings.youtubeApiKey;
  const log = [];
  const stamp = now();

  for (const ch of rows('channels')) {
    const url = (ch.props.url || '').trim();
    const platform = ch.props.platform;
    if (!url) continue;
    try {
      let stats = null;
      if (platform === 'YouTube') {
        const ref = ytChannelRef(url);
        if (!ref) throw new Error('ссылка вида youtube.com/@имя');
        if (!key) throw new Error('нужен YouTube API ключ в настройках');
        stats = await ytChannel(ref, key);
      } else if (platform === 'Telegram') {
        const n = tgName(url);
        if (!n) throw new Error('ссылка вида t.me/канал');
        stats = await tgChannel(n);
      } else if (platform === 'TikTok') {
        const n = ttName(url);
        if (!n) throw new Error('ссылка вида tiktok.com/@имя');
        stats = await ttProfile(n);
        delete stats.likes;
      } else continue;
      const props = { synced: stamp };
      for (const [k, v] of Object.entries(stats)) if (v != null && Number.isFinite(v)) props[k] = v;
      updatePage(ch.id, { props });
      log.push({ id: ch.id, title: ch.title, ok: true, stats });
    } catch (e) {
      log.push({ id: ch.id, title: ch.title, ok: false, error: e.message });
    }
  }

  const content = rows('content').filter((r) => r.props.url);
  const yt = content.map((r) => [r, ytVideoId(r.props.url)]).filter(([, id]) => id);
  if (yt.length && key) {
    try {
      const stats = await ytVideos(yt.map(([, id]) => id), key);
      for (const [r, id] of yt) if (stats[id]) { updatePage(r.id, { props: stats[id] }); log.push({ id: r.id, title: r.title, ok: true, stats: stats[id] }); }
    } catch (e) { log.push({ title: 'YouTube видео', ok: false, error: e.message }); }
  }
  for (const r of content) {
    try {
      let s = null;
      if (/t\.me\//.test(r.props.url)) s = await tgPost(r.props.url);
      else if (/tiktok\.com\/@[\w.-]+\/video\//.test(r.props.url)) s = await ttVideo(r.props.url);
      if (s) { updatePage(r.id, { props: s }); log.push({ id: r.id, title: r.title, ok: true, stats: s }); }
    } catch (e) { log.push({ id: r.id, title: r.title, ok: false, error: e.message }); }
  }

  setSettings({ lastSync: stamp, lastSyncLog: log });
  onChange?.();
  return { at: stamp, log };
}
