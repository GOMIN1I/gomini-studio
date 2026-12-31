import { api, refreshTree } from './api.js';
import { blocksToMarkdown, markdownToBlocks } from '../../shared/markdown.mjs';
import { instant, toWall } from './tz.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const safeHref = (h) => (/^(https?:|mailto:|tel:|#|\/media\/)/i.test(String(h || '').trim()) ? h : '');
const fileName = (t) => (t || 'Без названия').replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 80) || 'page';
const MEDIA = /\/media\/[^"\\\s)]+/g;
const MEDIA_LIMIT = 40 * 1024 * 1024;

export function download(name, body, type = 'text/plain') {
  const url = URL.createObjectURL(body instanceof Blob ? body : new Blob([body], { type: `${type};charset=utf-8` }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ---------- CSV ----------
const cellText = (p, v) => (v == null ? '' : p.type === 'checkbox' ? (v ? 'да' : '') : p.type === 'progress' ? `${v.done}/${v.total}` : Array.isArray(v) ? v.map((x) => (typeof x === 'object' ? x.name || x.url || '' : x)).join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v));
export function toCsv(schema, rows) {
  const q = (s) => (/[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const line = (r) => schema.map((p) => q(p.type === 'title' ? r.title || '' : cellText(p, r.props?.[p.id]))).join(',');
  return '\ufeff' + [schema.map((p) => q(p.name)).join(','), ...rows.map(line)].join('\r\n');
}
export function parseCsv(text) {
  const src = text.replace(/^\ufeff/, '');
  const first = src.split('\n')[0];
  const sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [[]]; let cur = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) { if (c === '"' && src[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c; }
    else if (c === '"' && !cur) quoted = true;
    else if (c === sep) { rows.at(-1).push(cur); cur = ''; }
    else if (c === '\n') { rows.at(-1).push(cur.replace(/\r$/, '')); cur = ''; rows.push([]); }
    else cur += c;
  }
  rows.at(-1).push(cur.replace(/\r$/, ''));
  return rows.filter((r) => r.some((x) => x.trim()));
}

// ---------- HTML ----------
const inline = (content) => (typeof content === 'string' ? esc(content) : Array.isArray(content) ? content.map((c) => {
  if (c.type === 'link') return `<a href="${esc(safeHref(c.href))}">${inline(c.content)}</a>`;
  let t = esc(c.text); const s = c.styles || {};
  if (s.code) t = `<code>${t}</code>`; if (s.bold) t = `<b>${t}</b>`; if (s.italic) t = `<i>${t}</i>`; if (s.strike) t = `<s>${t}</s>`; if (s.underline) t = `<u>${t}</u>`;
  return t;
}).join('') : '');
function blocksHtml(blocks, media) {
  return (blocks || []).map((b) => {
    const p = b.props || {}, t = inline(b.content), kids = b.children?.length ? `<div class="in">${blocksHtml(b.children, media)}</div>` : '';
    const src = esc(media[p.url] || safeHref(p.url));
    switch (b.type) {
      case 'heading': { const n = Math.min(6, (p.level || 1) + 1); return `<h${n}>${t}</h${n}>${kids}`; }
      case 'bulletListItem': return `<ul><li>${t}${kids}</li></ul>`;
      case 'numberedListItem': return `<p class="n">${t}</p>${kids}`;
      case 'checkListItem': return `<p class="c">${p.checked ? '☑' : '☐'} ${t}</p>${kids}`;
      case 'toggleListItem': return `<details open><summary>${t}</summary>${kids}</details>`;
      case 'quote': return `<blockquote>${t}</blockquote>${kids}`;
      case 'callout': return `<aside>${esc(p.emoji || '✦')} ${t}</aside>${kids}`;
      case 'codeBlock': return `<pre><code>${t}</code></pre>`;
      case 'divider': return '<hr>';
      case 'image': return `<figure><img src="${src}" alt="${esc(p.caption)}"><figcaption>${esc(p.caption)}</figcaption></figure>`;
      case 'video': return `<video controls src="${src}"></video>`;
      case 'audio': return `<audio controls src="${src}"></audio>`;
      case 'file': case 'embed': return `<p><a href="${src}">${esc(p.name || p.url)}</a></p>`;
      case 'table': return `<table>${(b.content?.rows || []).map((r) => `<tr>${r.cells.map((c) => `<td>${inline(Array.isArray(c) ? c : c.content)}</td>`).join('')}</tr>`).join('')}</table>`;
      case 'dbview': return '';
      default: return `<p>${t || '&nbsp;'}</p>${kids}`;
    }
  }).join('\n');
}
const htmlDoc = (page, body) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(page.title)}</title><style>
body{font:17px/1.6 -apple-system,system-ui,sans-serif;max-width:720px;margin:8vh auto;padding:0 24px;color:#241316;background:#fdf9f7}h1{font-size:42px;line-height:1.1;letter-spacing:-.025em}img,video{max-width:100%;border-radius:12px}blockquote{margin:1em 0;padding-left:16px;border-left:3px solid #a3152f}aside{padding:14px 18px;border-radius:12px;background:#f5e4e2}pre{overflow:auto;padding:16px;border-radius:12px;background:#f3eae7}table{border-collapse:collapse;width:100%}td,th{border:1px solid #e3d2ce;padding:7px 10px;text-align:left}a{color:#a3152f}.in{padding-left:24px}ul{margin:.2em 0}.n,.c{margin:.2em 0}figcaption{font-size:14px;opacity:.7}</style></head><body><h1>${esc(page.icon || '')} ${esc(page.title)}</h1>${body}</body></html>`;

// ---------- media ----------
async function packMedia(json, limit = MEDIA_LIMIT) {
  const media = {}, skipped = []; let total = 0;
  for (const url of new Set(json.match(MEDIA) || [])) {
    try {
      const blob = await (await fetch(url)).blob();
      if (total + blob.size > limit) { skipped.push(url); continue; }
      total += blob.size;
      media[url] = await new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(blob); });
    } catch { skipped.push(url); }
  }
  return { media, skipped };
}

// ---------- .gomini: a page with everything inside it ----------
const slim = (p) => ({ id: p.id, parent_id: p.parent_id, db_id: p.db_id, kind: p.kind, title: p.title, icon: p.icon, cover: p.cover, props: p.props?._live ? { ...p.props, _live: undefined } : p.props, content: p.content, schema: p.schema, views: p.views });
async function collect(id, tree, seen, out) {
  if (seen.has(id)) return;
  seen.add(id);
  const p = await api.page(id);
  out.push(slim(p));
  for (const r of p.kind === 'database' ? p.rows : []) await collect(r.id, tree, seen, out);
  for (const k of tree.filter((t) => t.parent_id === id)) await collect(k.id, tree, seen, out);
}
async function pack(ids, limit) {
  const { pages: tree } = await api.tree();
  const pages = [], seen = new Set();
  for (const id of ids || tree.filter((t) => !t.parent_id).map((t) => t.id)) await collect(id, tree, seen, pages);
  const { media, skipped } = await packMedia(JSON.stringify(pages), limit);
  return { doc: { format: 'gomini', version: 1, exported_at: new Date().toISOString(), pages, media }, skipped };
}

// ---------- office files (their code is loaded only when asked for) ----------
const MIME = { docx: 'wordprocessingml.document', xlsx: 'spreadsheetml.sheet', pptx: 'presentationml.presentation' };
async function loadImages(blocks) {
  const out = {}, urls = new Set();
  const walk = (bs) => (bs || []).forEach((b) => { if (b.type === 'image' && String(b.props?.url).startsWith('/media/')) urls.add(b.props.url); walk(b.children); });
  walk(blocks);
  for (const url of urls) {
    try {
      let blob = await (await fetch(url)).blob();
      const img = new Image(); const src = URL.createObjectURL(blob);
      img.src = src; await img.decode(); URL.revokeObjectURL(src);
      const w = img.naturalWidth || 800, h = img.naturalHeight || 600;
      let ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' }[blob.type];
      if (!ext) { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); c.getContext('2d').drawImage(img, 0, 0, w, h); blob = await new Promise((ok) => c.toBlob(ok, 'image/png')); ext = 'png'; } // Office does not read webp, avif, heic
      out[url] = { data: new Uint8Array(await blob.arrayBuffer()), ext, w, h };
    } catch { /* stays in the document as a caption */ }
  }
  return out;
}
const officeCell = (p, v) => {
  if (p.type === 'number') return v == null || v === '' ? null : Number(v);
  if (p.type === 'checkbox') return !!v;
  if (p.type === 'date' && typeof v === 'string' && v) { const timed = v.length > 10, d = timed ? toWall(instant(v)) : new Date(`${v}T00:00:00Z`); return Number.isNaN(d.getTime()) ? v : { wall: d, timed }; }
  return cellText(p, v);
};
async function exportOffice(page, kind, name) {
  const w = await import('./office-write.js');
  if (kind === 'ics') {
    const d = page.schema.filter((p) => p.type === 'date'), end = d.find((p) => p.id === 'end' || /конец|end/i.test(p.name)), start = d.find((p) => p !== end), notes = page.schema.find((p) => p.id === 'notes');
    const items = page.rows.filter((r) => start && typeof r.props[start.id] === 'string' && r.props[start.id]).map((r) => ({ id: r.id, title: r.title, start: r.props[start.id], end: end && r.props[end.id], allDay: !!r.props.allday, notes: notes && r.props[notes.id] }));
    if (!items.length) throw new Error('В этой базе нет записей с датой');
    return download(`${name}.ics`, w.toIcs({ title: page.title, items }), 'text/calendar');
  }
  let bytes;
  if (kind === 'xlsx') {
    // relations hold ids: show the names people see
    const titles = {};
    for (const db of new Set(page.schema.filter((p) => p.type === 'relation' && p.db).map((p) => p.db))) { try { for (const r of (await api.db(db)).rows) titles[r.id] = r.title; } catch { /* linked database is gone */ } }
    bytes = w.toXlsx({ title: page.title, cols: page.schema, rows: page.rows.map((r) => page.schema.map((p) => (p.type === 'title' ? r.title : p.type === 'relation' ? (r.props?.[p.id] || []).map((i) => titles[i] || '').filter(Boolean).join(', ') : officeCell(p, r.props?.[p.id])))) });
  } else {
    const names = Object.fromEntries((await api.tree()).pages.map((p) => [p.id, p.title]));
    bytes = w[kind === 'docx' ? 'toDocx' : 'toPptx']({ title: page.title || 'Без названия', blocks: page.content, images: await loadImages(page.content), names });
  }
  return download(`${name}.${kind}`, new Blob([bytes], { type: `application/vnd.openxmlformats-officedocument.${MIME[kind]}` }));
}

export const packPage = (id, limit) => pack([id], limit);
export const textOf = (page) => blocksToMarkdown(page.content || []).replace(/!\[[^\]]*\]\([^)]*\)|::\w+\[[^\]]*\]/g, '').replace(/\n{3,}/g, '\n\n').trim();
/** A page that came from another person. */
export async function importPage(text) { const id = await importGomini(text, true); await refreshTree(); return id; }

export async function exportPage(id, kind) {
  const page = await api.page(id);
  const name = fileName(page.title);
  if (['docx', 'xlsx', 'pptx', 'ics'].includes(kind)) return exportOffice(page, kind, name);
  if (kind === 'csv') return download(`${name}.csv`, toCsv(page.schema, page.rows), 'text/csv');
  if (kind === 'json') return download(`${name}.json`, JSON.stringify(slim(page), null, 2), 'application/json');
  if (kind === 'md') return download(`${name}.md`, `# ${page.title}\n\n${blocksToMarkdown(page.content)}\n`, 'text/markdown');
  if (kind === 'html') {
    const { media } = await packMedia(JSON.stringify(page.content));
    return download(`${name}.html`, htmlDoc(page, blocksHtml(page.content, media)), 'text/html');
  }
  const { doc, skipped } = await pack([id]);
  download(`${name}.gomini`, JSON.stringify(doc), 'application/json');
  return skipped.length;
}
export async function exportAll() {
  const { doc, skipped } = await pack(null);
  download(`GOMINI STUDIO ${new Date().toISOString().slice(0, 10)}.gomini`, JSON.stringify(doc), 'application/json');
  return skipped.length;
}

// ---------- import ----------
function cleanBlocks(blocks, ids) {
  const inl = (c) => (Array.isArray(c) ? c.map((x) => (x?.type === 'link' ? (safeHref(x.href) ? x : { type: 'text', text: (x.content || []).map((y) => y.text).join(''), styles: {} }) : x)) : c);
  return (Array.isArray(blocks) ? blocks : []).filter((b) => b && typeof b.type === 'string').map((b) => {
    const props = { ...b.props };
    if (props.url) props.url = safeHref(props.url);
    if (props.dbId) props.dbId = ids[props.dbId] || props.dbId;
    return { ...b, props, content: inl(b.content), children: cleanBlocks(b.children, ids) };
  });
}
const ownArt = (v) => (/^(grad:[a-z]+|\/media\/.+)$/.test(String(v || '')) ? v : null);
async function importGomini(text, foreign = false) {
  let doc = JSON.parse(text);
  if (doc.format !== 'gomini' || !Array.isArray(doc.pages)) throw new Error('Это не файл .gomini');
  if (doc.version > 1) throw new Error('Файл создан в более новой версии GOMINI STUDIO');
  let raw = JSON.stringify(doc.pages);
  for (const [url, data] of Object.entries(doc.media || {})) {
    if (!/^\/media\/[^"\\]+$/.test(url) || !String(data).startsWith('data:')) continue;
    const blob = await (await fetch(data)).blob();
    const up = await api.upload(new File([blob], url.split('/').pop().replace(/^[0-9a-f]{10}-/, '')));
    raw = raw.replaceAll(url, up.url);
  }
  const pages = JSON.parse(raw);
  const ids = Object.fromEntries(pages.map((p) => [p.id, crypto.randomUUID().replace(/-/g, '').slice(0, 16)]));
  const schemas = {};
  for (const p of pages) if (p.schema) schemas[p.id] = p.schema;
  // pages and databases first, rows after them: a row needs its database to exist
  for (const p of [...pages.filter((x) => x.kind !== 'row'), ...pages.filter((x) => x.kind === 'row' && ids[x.db_id])]) {
    const props = { ...p.props }; delete props._live;
    // someone else's page must not load pictures from an address they control
    if (foreign) { p.cover = ownArt(p.cover); if ('wallpaper' in props) props.wallpaper = ownArt(props.wallpaper); }
    for (const s of schemas[p.db_id] || []) {
      if (s.type === 'relation' && Array.isArray(props[s.id])) props[s.id] = props[s.id].map((x) => ids[x] || x);
      if (s.type === 'progress') delete props[s.id];
    }
    await api.create({
      id: ids[p.id], kind: p.kind, parent_id: ids[p.parent_id] || null, title: String(p.title || ''), icon: p.icon, cover: p.cover, props,
      content: cleanBlocks(p.content, ids),
      ...(p.kind === 'row' ? { db_id: ids[p.db_id] } : {}),
      ...(p.schema ? { schema: p.schema.map((s) => (s.db ? { ...s, db: ids[s.db] || s.db } : s)), views: p.views } : {}),
    });
  }
  return ids[pages[0]?.id];
}
const EN_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const NUM = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/; // "007" and phone numbers stay text
const asDate = (v) => {
  if (v?.date) return v.date;
  if (typeof v !== 'string') return null;
  if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}.*)?$/.test(v)) return v;
  const m = v.match(/^([A-Za-z]+) (\d{1,2}), (\d{4})(?: (\d{1,2}):(\d{2}) (AM|PM))?$/), mi = m ? EN_MONTHS.indexOf(m[1].toLowerCase()) : -1; // the way Notion writes dates
  if (mi < 0) return null;
  const p = (n) => String(n).padStart(2, '0'), day = `${m[3]}-${p(mi + 1)}-${p(m[2])}`;
  return m[4] ? `${day}T${p((Number(m[4]) % 12) + (m[6] === 'PM' ? 12 : 0))}:${m[5]}` : day;
};
/** A grid of cells -> a database. The first row names the columns, and column types are read from the values. */
async function makeDb(title, [head = [], ...rows], parent_id = null) {
  const width = Math.max(head.length, ...rows.map((r) => r.length), 1), show = (v) => (v == null ? '' : v.date || (v === true ? 'да' : v === false ? 'нет' : String(v)));
  const cols = Array.from({ length: width }, (_, i) => {
    const vals = rows.map((r) => r[i]).filter((v) => v != null && String(v).trim() !== '');
    const every = (f) => vals.length > 0 && vals.every(f);
    const type = !i ? 'title' : every((v) => typeof v === 'number' || (typeof v === 'string' && NUM.test(v.trim()))) ? 'number' : every((v) => typeof v === 'boolean' || /^(yes|no)$/i.test(v)) ? 'checkbox' : every((v) => asDate(v)) ? 'date' : 'text';
    return { id: i ? `c${i}` : 'title', name: show(head[i]).trim() || `Поле ${i + 1}`, type };
  });
  const conv = (c, v) => (v == null || v === '' ? null : c.type === 'number' ? Number(v) : c.type === 'checkbox' ? v === true || /^yes$/i.test(v) : c.type === 'date' ? asDate(v) : show(v));
  const { id } = await api.create({ kind: 'database', parent_id, title, icon: '▦', schema: cols, views: [{ id: 'table', name: 'Таблица', type: 'table' }] });
  const made = [];
  for (const r of rows) made.push(await api.create({ db_id: id, title: show(r[0]), props: Object.fromEntries(cols.slice(1).map((c, i) => [c.id, conv(c, r[i + 1])]).filter(([, v]) => v !== null)) }));
  return { id, rows: made };
}
async function makeSheets(title, sheets) {
  if (!sheets.length) throw new Error('Таблица пустая');
  if (sheets.length === 1) return (await makeDb(title, sheets[0].rows)).id;
  const { id } = await api.create({ title, icon: '▦' });
  for (const s of sheets) await makeDb(s.name || 'Лист', s.rows, id);
  return id;
}
async function uploadPictures(blocks) {
  for (const b of blocks) {
    if (b.bytes) { b.props.url = (await api.upload(new File([b.bytes], b.file))).url; delete b.bytes; delete b.file; }
    await uploadPictures(b.children || []);
  }
  return blocks;
}
async function makePage(title, doc) {
  const { id } = await api.create({ title: doc.title || title, icon: '📄', content: cleanBlocks(await uploadPictures(doc.blocks), {}) });
  return id;
}
const splitTitle = (md, title) => { const h = md.match(/^\s*#\s+(.+)\n?/); return h ? [h[1].trim(), md.slice(h[0].length)] : [title, md]; };

// ---------- archives: a Notion export or any folder of notes ----------
async function importZip(bytes, title, read) {
  const dec = new TextDecoder(), files = {};
  const open = (b, depth) => { for (const [k, v] of Object.entries(read.unzip(b))) { if (/\.zip$/i.test(k) && depth < 2) open(v, depth + 1); else files[k] = v; } }; // Notion puts parts inside a zip
  open(bytes, 0);
  const clean = (n) => n.replace(/\s+[0-9a-f]{32}(?=$|_all$)/i, '').replace(/_all$/, '').trim() || 'Без названия';
  const paths = Object.keys(files).sort((a, b) => a.split('/').length - b.split('/').length || /\.csv$/i.test(b) - /\.csv$/i.test(a) || a.localeCompare(b)); // parents first, tables before the pages of their rows
  const notes = paths.filter((p) => /\.(md|markdown|txt|csv)$/i.test(p));
  if (!notes.length) throw new Error('В архиве нет страниц Markdown или таблиц CSV');
  const { id: root } = await api.create({ title, icon: '📦' });
  const made = {}, rowsIn = {}, uploaded = {};
  // Notion adds an id to file names but, in newer exports, not to folder names: remember both spellings
  const keep = (map, k, v) => { map[k] = v; map[k.split('/').map(clean).join('/')] ??= v; };
  const find = (map, k) => map[k] ?? map[k.split('/').map(clean).join('/')];
  const parent = (p) => { const d = p.split('/').slice(0, -1); while (d.length) { const k = find(made, d.join('/')); if (k) return k; d.pop(); } return root; };
  for (const p of notes) {
    if (!/\.csv$/i.test(p)) { await addNote(p); continue; }
    const stem = p.replace(/\.csv$/i, '');
    if (!stem.endsWith('_all') && files[`${stem}_all.csv`]) continue; // "_all" is the same table without the view's filter
    const grid = parseCsv(dec.decode(files[p])); if (!grid.length) continue;
    const base = stem.replace(/_all$/, ''), db = await makeDb(clean(base.split('/').pop()), grid, parent(p));
    keep(made, base, db.id); keep(rowsIn, base, db.rows);
  }
  async function addNote(p) {
    const stem = p.replace(/\.[^.]+$/, ''), dir = p.split('/').slice(0, -1).join('/');
    let [name, md] = splitTitle(dec.decode(files[p]), clean(stem.split('/').pop()));
    for (const m of [...md.matchAll(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g)]) {
      let rel; try { rel = decodeURIComponent(m[3]); } catch { continue; }
      if (/^[a-z]+:/i.test(rel)) continue;
      const full = (dir ? `${dir}/${rel}` : rel).split('/').reduce((o, s) => { if (s === '..') o.pop(); else if (s !== '.') o.push(s); return o; }, []).join('/');
      if (!files[full] || /\.(md|csv)$/i.test(full)) continue;
      uploaded[full] ||= (await api.upload(new File([files[full]], full.split('/').pop()))).url;
      md = md.replaceAll(`](${m[3]})`, `](${uploaded[full]})`);
    }
    const row = find(rowsIn, dir)?.find((r) => r.title === name && !r.used);
    if (row) { row.used = true; keep(made, stem, row.id); md = md.replace(/^\s*(?:[^\n:]{1,60}: [^\n]*\n)+/, ''); } // a row's properties are already in its columns
    const content = cleanBlocks(markdownToBlocks(md), {});
    if (row) await api.update(row.id, { content });
    else keep(made, stem, (await api.create({ title: name, icon: '📄', parent_id: parent(p), content })).id);
  }
  return root;
}

export async function importFile(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  const title = file.name.replace(/\.[^.]+$/, '');
  let id;
  if (ext === 'gomini') id = await importGomini(await file.text());
  else if (ext === 'csv' || ext === 'tsv') ({ id } = await makeDb(title, parseCsv(await file.text())));
  else if (['docx', 'docm', 'odt', 'pptx', 'pptm', 'xlsx', 'xlsm', 'ods', 'zip', 'ics'].includes(ext)) {
    const read = await import('./office-read.js');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (/^doc/.test(ext)) id = await makePage(title, read.readDocx(bytes));
    else if (ext === 'odt') id = await makePage(title, read.readOdt(bytes));
    else if (/^ppt/.test(ext)) id = await makePage(title, read.readPptx(bytes));
    else if (/^xls/.test(ext)) id = await makeSheets(title, read.readXlsx(bytes));
    else if (ext === 'ods') id = await makeSheets(title, read.readOds(bytes));
    else if (ext === 'zip') id = await importZip(bytes, title, read);
    else {
      const { name, events } = read.readIcs(new TextDecoder().decode(bytes));
      if (!events.length) throw new Error('В файле нет событий');
      // its own database, so a big import never mixes into «События» and is easy to remove
      ({ id } = await api.create({ kind: 'database', title: name || title, icon: '🗓️', views: [{ id: 'table', name: 'Таблица', type: 'table' }], schema: [{ id: 'title', name: 'Событие', type: 'title' }, { id: 'start', name: 'Когда', type: 'date' }, { id: 'end', name: 'Конец', type: 'date' }, { id: 'place', name: 'Место', type: 'text' }, { id: 'notes', name: 'Заметки', type: 'text' }, { id: 'repeat', name: 'Повтор', type: 'text' }] }));
      for (const { title: t, ...p } of events) await api.create({ db_id: id, title: t || '', props: Object.fromEntries(Object.entries(p).filter(([, v]) => v)) });
    }
  } else if (['md', 'markdown', 'txt'].includes(ext)) {
    const [t, md] = splitTitle(await file.text(), title);
    ({ id } = await api.create({ title: t, icon: '📄', content: cleanBlocks(markdownToBlocks(md), {}) }));
  } else if (['html', 'htm'].includes(ext)) {
    const d = new DOMParser().parseFromString(await file.text(), 'text/html');
    const lines = [...d.body.querySelectorAll('h1,h2,h3,h4,p,li,blockquote,pre')].filter((e) => !e.parentElement.closest('li,blockquote,pre')).map((e) => {
      const t = e.textContent.trim().replace(/\s+/g, ' ');
      return !t ? '' : /^H\d/.test(e.tagName) ? `${'#'.repeat(Math.min(3, Number(e.tagName[1])))} ${t}` : e.tagName === 'LI' ? `- ${t}` : e.tagName === 'BLOCKQUOTE' ? `> ${t}` : t;
    });
    ({ id } = await api.create({ title: d.title || title, icon: '📄', content: markdownToBlocks(lines.join('\n')) }));
  } else {
    const up = await api.upload(file);
    ({ id } = await api.create({ title, icon: '📎', content: markdownToBlocks(`![${file.name.replace(/[[\]]/g, '')}](${up.url})`) }));
  }
  await refreshTree();
  return id;
}
