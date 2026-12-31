// Office files -> plain structures the importer turns into pages and databases. Runs in the browser, nothing is uploaded.
import { unzipSync, strFromU8 } from 'fflate';

const MAX = 400 * 1024 * 1024; // unpacked: protects from zip bombs
export function unzip(bytes) {
  let total = 0;
  return unzipSync(bytes, { filter: (f) => { total += f.originalSize; if (total > MAX) throw new Error('Архив слишком большой (больше 400 МБ внутри)'); return !f.name.endsWith('/') && !/(^|\/)(__MACOSX|\.DS_Store)/.test(f.name); } });
}
const xml = (z, p) => { if (!z[p]) return null; const d = new DOMParser().parseFromString(strFromU8(z[p]), 'application/xml'); if (d.getElementsByTagName('parsererror').length) throw new Error('Файл повреждён'); return d; };
const all = (n, name) => (n ? [...n.getElementsByTagNameNS('*', name)] : []);
const one = (n, name) => (n ? n.getElementsByTagNameNS('*', name)[0] : undefined);
const kids = (n, name) => (n ? [...n.children].filter((c) => !name || c.localName === name) : []);
const at = (n, name) => { if (!n) return null; for (const a of n.attributes) if (a.localName === name) return a.value; return null; };
const join = (base, target) => { if (target.startsWith('/')) return target.slice(1); const out = base.split('/').slice(0, -1); for (const s of target.split('/')) { if (s === '..') out.pop(); else if (s !== '.') out.push(s); } return out.join('/'); };
const relsOf = (z, p) => { const i = p.lastIndexOf('/') + 1; return Object.fromEntries(all(xml(z, `${p.slice(0, i)}_rels/${p.slice(i)}.rels`), 'Relationship').map((r) => [at(r, 'Id'), at(r, 'TargetMode') === 'External' ? { href: at(r, 'Target') } : { path: join(p, at(r, 'Target')) }])); };
const uid = () => crypto.randomUUID();
const block = (type, content = [], props = {}) => ({ id: uid(), type, props, content, children: [] });
const table = (rows) => ({ id: uid(), type: 'table', props: {}, children: [], content: { type: 'tableContent', headerRows: 1, columnWidths: rows[0].map(() => null), rows: rows.map((r) => ({ cells: r })) } });
const square = (rows) => { const n = Math.max(1, ...rows.map((r) => r.length)); return rows.map((r) => Array.from({ length: n }, (_, i) => r[i] || [])); };
const txt = (text, styles = {}) => ({ type: 'text', text, styles });
const flat = (content) => content.map((c) => (c.type === 'link' ? flat(c.content) : c.text)).join('');
/** Puts list items under the previous item of a smaller level. */
function nest(list) {
  const root = [], stack = [];
  for (const { b, lvl } of list) {
    if (lvl == null) { stack.length = 0; root.push(b); continue; }
    while (stack.length && stack.at(-1).lvl >= lvl) stack.pop();
    (stack.length ? stack.at(-1).b.children : root).push(b); stack.push({ b, lvl });
  }
  return root;
}
/** Pictures are kept as { zip bytes } and get a real address after the upload. */
const picture = (z, p, name) => (z[p] ? { ...block('image', undefined, { url: '', caption: name || '' }), content: undefined, bytes: z[p], file: p.split('/').pop() } : null);

// ---------- Word ----------
export function readDocx(bytes) {
  const z = unzip(bytes), P = 'word/document.xml', doc = xml(z, P);
  if (!doc) throw new Error('Это не документ Word');
  const rel = relsOf(z, P), styles = {}, fmt = {}; let title = '';
  for (const s of all(xml(z, 'word/styles.xml'), 'style')) styles[at(s, 'styleId')] = { name: (at(one(s, 'name'), 'val') || '').toLowerCase(), num: one(s, 'numPr'), base: at(one(s, 'basedOn'), 'val') };
  const nx = xml(z, 'word/numbering.xml'), abs = Object.fromEntries(all(nx, 'abstractNum').map((a) => [at(a, 'abstractNumId'), Object.fromEntries(kids(a, 'lvl').map((l) => [at(l, 'ilvl'), at(one(l, 'numFmt'), 'val')]))]));
  for (const n of kids(nx?.documentElement, 'num')) fmt[at(n, 'numId')] = abs[at(one(n, 'abstractNumId'), 'val')] || {};
  const on = (rpr, name) => { const e = kids(rpr, name)[0]; return !!e && !['0', 'false', 'none'].includes(at(e, 'val')); };
  const inline = (node, pics) => [...node.children].flatMap((c) => {
    if (c.localName === 'r') {
      const rp = kids(c, 'rPr')[0], s = {};
      if (on(rp, 'b')) s.bold = true; if (on(rp, 'i')) s.italic = true; if (on(rp, 'strike')) s.strike = true; if (on(rp, 'u')) s.underline = true;
      let t = '';
      for (const k of c.children) { if (k.localName === 't') t += k.textContent; else if (k.localName === 'tab') t += '\t'; else if (k.localName === 'br') t += at(k, 'type') === 'page' ? '' : '\n'; }
      for (const b of all(c, 'blip')) { const p = picture(z, rel[at(b, 'embed')]?.path, at(one(c, 'docPr'), 'descr')); if (p) pics.push(p); }
      return t ? [txt(t, s)] : [];
    }
    if (c.localName === 'hyperlink') { const inner = inline(c, pics), h = rel[at(c, 'id')]?.href; return h && inner.length ? [{ type: 'link', href: h, content: inner }] : inner; }
    return ['ins', 'smartTag', 'sdt', 'sdtContent', 'fldSimple'].includes(c.localName) ? inline(c, pics) : [];
  });
  const out = [];
  const walk = (node) => { for (const c of node.children) {
    if (c.localName === 'sdt') { const k = kids(c, 'sdtContent')[0]; if (k) walk(k); continue; }
    if (c.localName === 'tbl') { const rows = kids(c, 'tr').map((r) => kids(r, 'tc').map((d) => all(d, 'p').flatMap((p, i) => [...(i ? [txt('\n')] : []), ...inline(p, [])]))); if (rows.length) out.push({ b: table(square(rows)) }); continue; }
    if (c.localName !== 'p') continue;
    const pp = kids(c, 'pPr')[0], st = styles[at(one(pp, 'pStyle'), 'val')], name = st?.name || '', pics = [], content = inline(c, pics);
    const np = kids(pp, 'numPr')[0] || st?.num, id = at(one(np, 'numId'), 'val'), lvl = Number(at(one(np, 'ilvl'), 'val') ?? (name.match(/^list (?:bullet|number) (\d)$/)?.[1] || 1) - 1);
    const h = name.match(/^heading (\d)/), text = flat(content).trim();
    if (name === 'title' && !title && text) title = text;
    else if (text) {
      const check = text.match(/^([☐☑☒])\s*/);
      if (h || name === 'title') out.push({ b: block('heading', content, { level: Math.min(3, Number(h?.[1] || 1)) }) });
      else if (check) { content[0] = { ...content[0], text: content[0].text?.replace(/^\s*[☐☑☒]\s*/, '') ?? '' }; out.push({ b: block('checkListItem', content.filter((q) => q.type === 'link' || q.text), { checked: check[1] !== '☐' }), lvl: 0 }); }
      else if (np && id !== '0') out.push({ b: block((fmt[id]?.[lvl] || 'bullet') === 'bullet' ? 'bulletListItem' : 'numberedListItem', content), lvl });
      else out.push({ b: block(/quote/.test(name) ? 'quote' : 'paragraph', content) });
    }
    for (const p of pics) out.push({ b: p });
  } };
  walk(one(doc, 'body'));
  return { title, blocks: nest(out) };
}

// ---------- Excel ----------
const p2 = (n) => String(n).padStart(2, '0');
const wall = (d) => { const day = `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`; return d.getUTCHours() || d.getUTCMinutes() ? `${day}T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}` : day; };
export function readXlsx(bytes) {
  const z = unzip(bytes), P = 'xl/workbook.xml', wb = xml(z, P);
  if (!wb) throw new Error('Это не таблица Excel');
  const rel = relsOf(z, P), strings = all(xml(z, 'xl/sharedStrings.xml'), 'si').map((s) => all(s, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join(''));
  const sx = xml(z, 'xl/styles.xml'), custom = Object.fromEntries(all(sx, 'numFmt').map((f) => [at(f, 'numFmtId'), at(f, 'formatCode')]));
  const isDate = kids(one(sx, 'cellXfs'), 'xf').map((f) => { const id = Number(at(f, 'numFmtId')); return custom[id] ? /[dy]/i.test(custom[id].replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) : (id >= 14 && id <= 17) || id === 22; });
  const shift = /^(1|true)$/.test(at(one(wb, 'workbookPr'), 'date1904') || '') ? 24107 : 25569;
  return all(wb, 'sheet').map((s) => {
    const rows = all(xml(z, rel[at(s, 'id')]?.path), 'row').map((r) => {
      const out = [];
      kids(r, 'c').forEach((c, i) => {
        const ref = (at(c, 'r') || '').match(/^[A-Z]+/)?.[0], col = ref ? [...ref].reduce((n, q) => n * 26 + q.charCodeAt(0) - 64, 0) - 1 : i;
        const t = at(c, 't'), v = one(c, 'v')?.textContent;
        if (t === 'inlineStr') out[col] = all(c, 't').map((q) => q.textContent).join('');
        else if (v == null || t === 'e') out[col] = null;
        else if (t === 's') out[col] = strings[Number(v)] ?? '';
        else if (t === 'b') out[col] = v === '1';
        else if (t === 'str') out[col] = v;
        else if (t === 'd') out[col] = { date: v.slice(0, 16) };
        else if (isDate[Number(at(c, 's') || 0)] && Number(v) >= 1) out[col] = { date: wall(new Date(Math.round((Number(v) - shift) * 1440) * 60000)) };
        else out[col] = Number(v);
      });
      return Array.from(out, (q) => q ?? null);
    }).filter((r) => r.some((q) => q !== null && q !== ''));
    return { name: at(s, 'name'), rows };
  }).filter((s) => s.rows.length);
}

// ---------- PowerPoint ----------
export function readPptx(bytes) {
  const z = unzip(bytes), P = 'ppt/presentation.xml', pr = xml(z, P);
  if (!pr) throw new Error('Это не презентация PowerPoint');
  const rel = relsOf(z, P), out = [];
  all(pr, 'sldId').forEach((s, i) => {
    const path = rel[[...s.attributes].find((a) => a.localName === 'id' && a.namespaceURI)?.value]?.path, sl = xml(z, path); if (!sl) return;
    const r = relsOf(z, path), body = []; let title = null;
    const par = (p) => kids(p).flatMap((c) => { if (c.localName === 'br') return [txt('\n')]; if (!['r', 'fld'].includes(c.localName)) return []; const rp = kids(c, 'rPr')[0], st = {}; if (at(rp, 'b') === '1') st.bold = true; if (at(rp, 'i') === '1') st.italic = true; const t = kids(c, 't')[0]?.textContent, h = r[at(one(rp, 'hlinkClick'), 'id')]?.href; return !t ? [] : h ? [{ type: 'link', href: h, content: [txt(t, st)] }] : [txt(t, st)]; });
    const walk = (n) => { for (const c of n.children) {
      if (c.localName === 'grpSp') walk(c);
      else if (c.localName === 'sp') {
        const ph = one(c, 'ph'), type = at(ph, 'type'); if (['sldNum', 'dt', 'ftr'].includes(type)) continue;
        const ps = kids(kids(c, 'txBody')[0], 'p').map((p) => ({ p, c: par(p) })).filter((q) => flat(q.c).trim());
        if (/^(ctrT|t)itle$/.test(type || '') && title == null && ps.length) { title = ps.map((q) => flat(q.c)).join(' ').trim(); continue; }
        for (const q of ps) { const pp = kids(q.p, 'pPr')[0], bullet = ph && !['subTitle'].includes(type) && !one(pp, 'buNone'); body.push(bullet ? { b: block('bulletListItem', q.c), lvl: Number(at(pp, 'lvl') || 0) } : { b: block('paragraph', q.c) }); }
      } else if (c.localName === 'pic') { const b = picture(z, r[at(one(c, 'blip'), 'embed')]?.path, at(one(c, 'cNvPr'), 'descr')); if (b) body.push({ b }); }
      else if (c.localName === 'graphicFrame') { const rows = all(c, 'tr').map((t) => kids(t, 'tc').map((d) => all(d, 'p').flatMap(par))); if (rows.length) body.push({ b: table(square(rows)) }); }
    } };
    walk(one(sl, 'spTree'));
    const notes = Object.values(r).find((q) => /notesSlide/.test(q.path || ''));
    const said = notes ? all(xml(z, notes.path), 'sp').filter((q) => at(one(q, 'ph'), 'type') === 'body').flatMap((q) => all(q, 'p').map((p) => all(p, 't').map((t) => t.textContent).join(''))).join('\n').trim() : '';
    out.push(...(i ? [block('divider', undefined)] : []), block('heading', [txt(title || `Слайд ${i + 1}`)], { level: 2 }), ...nest(body), ...(said ? [block('quote', [txt(said)])] : []));
  });
  return { title: '', blocks: out };
}

// ---------- OpenDocument (LibreOffice, Google) ----------
const odText = (n) => [...n.childNodes].map((c) => (c.nodeType === 3 ? c.data : c.localName === 's' ? ' '.repeat(Number(at(c, 'c') || 1)) : c.localName === 'tab' ? '\t' : c.localName === 'line-break' ? '\n' : ['note', 'annotation', 'frame'].includes(c.localName) ? '' : odText(c))).join('');
export function readOdt(bytes) {
  const z = unzip(bytes), body = one(xml(z, 'content.xml'), 'text'), out = []; let title = '';
  if (!body) throw new Error('Это не документ OpenDocument');
  const walk = (node, lvl = null) => { for (const c of node.children) {
    if (c.localName === 'h' || c.localName === 'p') {
      const t = odText(c).trim();
      if (t) { if (/^title$/i.test(at(c, 'style-name') || '') && !title) title = t; else out.push(c.localName === 'h' ? { b: block('heading', [txt(t)], { level: Math.min(3, Number(at(c, 'outline-level') || 1)) }) } : lvl == null ? { b: block('paragraph', [txt(t)]) } : { b: block('bulletListItem', [txt(t)]), lvl }); }
      for (const i of all(c, 'image')) { const b = picture(z, at(i, 'href')); if (b) out.push({ b }); }
    } else if (c.localName === 'list') kids(c, 'list-item').forEach((i) => walk(i, lvl == null ? 0 : lvl + 1));
    else if (c.localName === 'table') { const rows = all(c, 'table-row').map((r) => kids(r, 'table-cell').map((d) => [txt(kids(d, 'p').map(odText).join('\n'))])); if (rows.length) out.push({ b: table(square(rows)) }); }
    else if (c.localName === 'section') walk(c);
  } };
  walk(body);
  return { title, blocks: nest(out) };
}
export function readOds(bytes) {
  const sheets = one(xml(unzip(bytes), 'content.xml'), 'spreadsheet');
  if (!sheets) throw new Error('Это не таблица OpenDocument');
  return kids(sheets, 'table').map((t) => ({ name: at(t, 'name'), rows: all(t, 'table-row').flatMap((r) => {
    const row = [];
    for (const c of kids(r)) {
      const type = at(c, 'value-type'), s = kids(c, 'p').map(odText).join('\n');
      const v = ['float', 'currency', 'percentage'].includes(type) ? Number([...c.attributes].find((a) => a.name === 'office:value')?.value) : type === 'boolean' ? at(c, 'boolean-value') === 'true' : type === 'date' ? { date: at(c, 'date-value').slice(0, 16) } : s || null;
      const n = Number(at(c, 'number-columns-repeated') || 1); if (v !== null || n < 1000) for (let i = 0; i < n; i++) row.push(v); // the tail of a sheet is one huge empty cell
    }
    return row.some((q) => q !== null) ? Array.from({ length: Math.min(1000, Number(at(r, 'number-rows-repeated') || 1)) }, () => row) : [];
  }) })).filter((s) => s.rows.length);
}

// ---------- iCalendar ----------
export function readIcs(text) {
  const un = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1'), out = []; let ev = null, skip = 0, name = '';
  const when = (v, params) => {
    const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/); if (!m) return null;
    const day = `${m[1]}-${m[2]}-${m[3]}`; if (!m[4]) return day;
    const w = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]), tz = params.match(/TZID="?([^;:"]+)/i)?.[1];
    if (m[7]) return new Date(w).toISOString();
    if (tz) { try { // two passes settle the offset around a clock change
      const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
      const seen = (t) => { const q = Object.fromEntries(f.formatToParts(new Date(t)).map((k) => [k.type, Number(k.value)])); return Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute); };
      let t = w; for (let i = 0; i < 2; i++) t += w - seen(t); return new Date(t).toISOString();
    } catch { /* unknown zone name: keep the clock time */ } }
    return `${day}T${m[4]}:${m[5]}`;
  };
  for (const l of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    const m = l.match(/^([\w-]+)((?:;(?:"[^"]*"|[^":])*)?):(.*)$/); if (!m) continue;
    const [, k, params, v] = m, K = k.toUpperCase();
    if (K === 'BEGIN') { if (v === 'VEVENT') ev = {}; else if (ev) skip++; } else if (K === 'END') { if (v === 'VEVENT') { if (ev?.start) out.push(ev); ev = null; } else if (ev) skip--; }
    else if (!ev) { if (K === 'X-WR-CALNAME') name = un(v); }
    else if (!skip) { if (K === 'SUMMARY') ev.title = un(v); else if (K === 'DTSTART') ev.start = when(v, params); else if (K === 'DTEND') ev.end = when(v, params); else if (K === 'DESCRIPTION') ev.notes = un(v); else if (K === 'LOCATION') ev.place = un(v); else if (K === 'RRULE') ev.repeat = v; }
  }
  for (const e of out) if (e.start.length === 10 && e.end?.length === 10) { const d = new Date(Date.parse(`${e.end}T00:00:00Z`) - 864e5).toISOString().slice(0, 10); e.end = d > e.start ? d : null; } // DTEND is exclusive
  return { name, events: out };
}
