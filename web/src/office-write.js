// Word, Excel, PowerPoint and calendar files, written by hand as OOXML: no server, no heavy libraries.
import { locale } from './i18n.js';
import { zipSync, strToU8 } from 'fflate';
import { instant } from './tz.js';

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const x = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';
const CT = 'application/vnd.openxmlformats-officedocument.';
const rels = (list) => `${HEAD}<Relationships xmlns="${PKG}/relationships">${list.map(([id, type, target, ext]) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${x(target)}"${ext ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
const types = (over) => `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/>${over.map(([p, t]) => `<Override PartName="/${p}" ContentType="${CT}${t}+xml"/>`).join('')}</Types>`;
const pack = (files) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v])), { level: 6 });
const webLink = (h) => /^(https?:|mailto:|tel:)/i.test(String(h || '').trim());

/** Flat runs: [{ text, styles, href }] */
const runs = (content) => (typeof content === 'string' ? [{ text: content, styles: {} }] : Array.isArray(content) ? content.flatMap((c) => (c.type === 'link' ? runs(c.content).map((r) => ({ ...r, href: c.href })) : c.text != null ? [{ text: c.text, styles: c.styles || {} }] : [])) : []);
const plain = (content) => runs(content).map((r) => r.text).join('');
const cellContent = (c) => (Array.isArray(c) || typeof c === 'string' ? c : c?.content);
const tableRows = (b) => (b.content?.rows || []).map((r) => r.cells.map((c) => runs(cellContent(c))));

// ---------- Word ----------
/** images: { url: { data: Uint8Array, ext, w, h } } */
export function toDocx({ title, blocks, images = {}, names = {} }) {
  const rel = [['rId1', 'styles', 'styles.xml'], ['rId2', 'numbering', 'numbering.xml'], ['rId3', 'settings', 'settings.xml']];
  const files = {}, nums = []; let pic = 0;
  const link = (href) => { let r = rel.find((y) => y[3] && y[2] === href); if (!r) { r = [`rId${rel.length + 1}`, 'hyperlink', href, true]; rel.push(r); } return r[0]; };
  const run = ({ text, styles: s }, color) => `<w:r><w:rPr>${s.code ? '<w:rFonts w:ascii="Menlo" w:hAnsi="Menlo" w:cs="Menlo"/>' : ''}${s.bold ? '<w:b/>' : ''}${s.italic ? '<w:i/>' : ''}${s.strike ? '<w:strike/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}${s.underline || color ? '<w:u w:val="single"/>' : ''}</w:rPr>${text.split('\n').map((t) => `<w:t xml:space="preserve">${x(t)}</w:t>`).join('<w:br/>')}</w:r>`;
  const inl = (list) => list.map((r) => (webLink(r.href) ? `<w:hyperlink r:id="${link(r.href)}">${run(r, '9B1C31')}</w:hyperlink>` : run(r))).join('');
  const para = (list, ppr = '') => `<w:p><w:pPr>${ppr}</w:pPr>${inl(list)}</w:p>`;
  const ind = (d) => (d ? `<w:ind w:left="${d * 420}"/>` : '');
  const image = (b, d) => {
    const im = images[b.props.url]; if (!im) return para([{ text: b.props.caption || b.props.name || b.props.url, styles: {}, href: b.props.url }], ind(d));
    const n = ++pic, id = `rId${rel.length + 1}`; rel.push([id, 'image', `media/i${n}.${im.ext}`]); files[`word/media/i${n}.${im.ext}`] = im.data;
    const k = Math.min(1, 600 / im.w, 780 / im.h), cx = Math.max(1, Math.round(im.w * k * 9525)), cy = Math.max(1, Math.round(im.h * k * 9525));
    return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="i${n}" descr="${x(b.props.caption)}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="i${n}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>${b.props.caption ? para([{ text: b.props.caption, styles: { italic: true } }]) : ''}`;
  };
  const table = (b) => {
    const rows = tableRows(b), n = Math.max(1, ...rows.map((r) => r.length)), w = Math.floor(9354 / n);
    return `<w:tbl><w:tblPr><w:tblW w:w="${w * n}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="D8C3BF"/>`).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${w}"/>`.repeat(n)}</w:tblGrid>${rows.map((r, i) => `<w:tr>${Array.from({ length: n }, (_, k) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${!i && b.content.headerRows ? '<w:shd w:val="clear" w:color="auto" w:fill="F5E4E2"/>' : ''}</w:tcPr>${para(r[k] || [])}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl><w:p/>`;
  };
  const walk = (list, d = 0) => {
    let num = 0;
    return (list || []).map((b) => {
      const p = b.props || {}, t = runs(b.content);
      if (b.type !== 'numberedListItem') num = 0;
      const lvl = Math.min(d, 8); let out;
      switch (b.type) {
        case 'heading': out = para(t, `<w:pStyle w:val="Heading${Math.min(p.level || 1, 6)}"/>`); break;
        case 'bulletListItem': case 'toggleListItem': out = para(t, `<w:numPr><w:ilvl w:val="${lvl}"/><w:numId w:val="1"/></w:numPr>`); break;
        case 'numberedListItem': if (!num) { nums.push(lvl); num = nums.length + 1; } out = para(t, `<w:numPr><w:ilvl w:val="${lvl}"/><w:numId w:val="${num}"/></w:numPr>`); break;
        case 'checkListItem': out = para([{ text: p.checked ? '☑ ' : '☐ ', styles: {} }, ...t], ind(d)); break;
        case 'quote': out = para(t, '<w:pStyle w:val="Quote"/>'); break;
        case 'callout': out = para([{ text: `${p.emoji || '✦'} `, styles: {} }, ...t], `<w:shd w:val="clear" w:color="auto" w:fill="F5E4E2"/>${ind(d)}`); break;
        case 'codeBlock': out = para(t.map((r) => ({ ...r, styles: { code: true } })), '<w:shd w:val="clear" w:color="auto" w:fill="F3EEEC"/>'); break;
        case 'divider': out = '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D8C3BF"/></w:pBdr></w:pPr></w:p>'; break;
        case 'image': out = image(b, d); break;
        case 'table': out = table(b); break;
        case 'video': case 'audio': case 'file': case 'embed': out = para([{ text: p.caption || p.name || p.url || '', styles: {}, href: p.url }], ind(d)); break;
        case 'dbview': out = para([{ text: `▦ ${names[p.dbId] || 'База'}`, styles: { bold: true } }]); break;
        default: out = para(t, ind(d));
      }
      return out + (b.children?.length ? walk(b.children, d + 1) : '');
    }).join('');
  };
  const body = para([{ text: title, styles: {} }], '<w:pStyle w:val="Title"/>') + walk(blocks);
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const style = (id, name, ppr, rpr) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  const lvls = (fmt) => Array.from({ length: 9 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${fmt === 'bullet' ? '•' : `%${i + 1}.`}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(i + 1) * 420}" w:hanging="360"/></w:pPr></w:lvl>`).join('');
  return pack({
    '[Content_Types].xml': types([['word/document.xml', 'wordprocessingml.document.main'], ['word/styles.xml', 'wordprocessingml.styles'], ['word/numbering.xml', 'wordprocessingml.numbering'], ['word/settings.xml', 'wordprocessingml.settings']]),
    '_rels/.rels': rels([['rId1', 'officeDocument', 'word/document.xml']]),
    'word/_rels/document.xml.rels': rels(rel),
    'word/document.xml': `${HEAD}<w:document ${W} xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1276" w:right="1276" w:bottom="1276" w:left="1276" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    'word/styles.xml': `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="23"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${style('Title', 'Title', '<w:spacing w:after="240"/>', '<w:b/><w:sz w:val="52"/>')}${[36, 30, 26, 24, 23, 23].map((s, i) => style(`Heading${i + 1}`, `heading ${i + 1}`, `<w:keepNext/><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="${i}"/>`, `<w:b/><w:sz w:val="${s}"/>`)).join('')}${style('Quote', 'Quote', '<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="9B1C31"/></w:pBdr><w:ind w:left="300"/>', '<w:i/>')}</w:styles>`,
    'word/settings.xml': `${HEAD}<w:settings ${W}><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`,
    'word/numbering.xml': `${HEAD}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${lvls('bullet')}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>${lvls('decimal')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${nums.map((l, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${l}"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`).join('')}</w:numbering>`,
    ...files,
  });
}

// ---------- Excel ----------
const colName = (i) => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
/** cols: [{ name, type }], rows: [[value]] where a date is { wall: Date (UTC fields = wall clock), timed } */
export function toXlsx({ title, cols, rows }) {
  const cell = (v, r, c, s = 0) => {
    const ref = `${colName(c)}${r}`;
    if (v == null || v === '') return '';
    if (v.wall) return `<c r="${ref}" s="${v.timed ? 3 : 2}"><v>${v.wall.getTime() / 864e5 + 25569}</v></c>`;
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
    if (typeof v === 'boolean') return `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${s ? ` s="${s}"` : ''}><is><t xml:space="preserve">${x(String(v).slice(0, 32767))}</t></is></c>`;
  };
  const last = `${colName(Math.max(0, cols.length - 1))}${rows.length + 1}`;
  const width = (c) => Math.min(60, Math.max(11, cols[c].name.length + 3, ...rows.slice(0, 200).map((r) => (r[c]?.wall ? 17 : String(r[c] ?? '').length + 2))));
  const sheet = (title || 'Таблица').replace(/[\\/?*[\]:]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Таблица';
  const M = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  return pack({
    '[Content_Types].xml': types([['xl/workbook.xml', 'spreadsheetml.sheet.main'], ['xl/worksheets/sheet1.xml', 'spreadsheetml.worksheet'], ['xl/styles.xml', 'spreadsheetml.styles']]),
    '_rels/.rels': rels([['rId1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/_rels/workbook.xml.rels': rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'styles', 'styles.xml']]),
    'xl/workbook.xml': `${HEAD}<workbook ${M} xmlns:r="${R}"><sheets><sheet name="${x(sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/styles.xml': `${HEAD}<styleSheet ${M}><numFmts count="2"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/><numFmt numFmtId="165" formatCode="dd\\.mm\\.yyyy\\ hh:mm"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF5E4E2"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    'xl/worksheets/sheet1.xml': `${HEAD}<worksheet ${M}><dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols.map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${width(i)}" customWidth="1"/>`).join('')}</cols><sheetData>${[cols.map((c) => c.name), ...rows].map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i + 1, c, i ? 0 : 1)).join('')}</row>`).join('')}</sheetData><autoFilter ref="A1:${last}"/></worksheet>`,
  });
}

// ---------- PowerPoint ----------
/** H1/H2 and dividers start a new slide; long slides continue on the next one. */
export function toPptx({ title, blocks, images = {}, names = {} }) {
  const slides = [{ title, cover: true, body: [], pics: [], tables: [] }];
  const add = (t) => { slides.push({ title: t, body: [], pics: [], tables: [] }); return slides.at(-1); };
  let cur = null, weight = 0;
  const slide = () => { if (!cur) { cur = add(title); weight = 0; } return cur; };
  const line = (list, lvl, bullet) => {
    const n = Math.max(1, Math.ceil(list.map((r) => r.text).join('').length / 62));
    if (slide().body.length && weight + n > 10) { cur = add(cur.title); weight = 0; }
    cur.body.push({ list, lvl: Math.min(lvl, 4), bullet }); weight += n;
  };
  const walk = (list, d = 0) => { let num = 0; for (const b of list || []) {
    const p = b.props || {}, t = runs(b.content);
    num = b.type === 'numberedListItem' ? num + 1 : 0;
    if (b.type === 'heading' && (p.level || 1) <= 2) { cur = add(plain(b.content)); weight = 0; }
    else if (b.type === 'divider') cur = null;
    else if (b.type === 'image' && images[p.url]) slide().pics.push({ ...images[p.url], alt: p.caption });
    else if (b.type === 'table') { const rows = tableRows(b); for (let i = 1; i < Math.max(2, rows.length); i += 9) add(cur?.title || title).tables.push([rows[0] || [[]], ...rows.slice(i, i + 9)]); cur = null; }
    else if (b.type === 'dbview') line([{ text: `▦ ${names[p.dbId] || 'База'}`, styles: { bold: true } }], d, false);
    else if (['image', 'video', 'audio', 'file', 'embed'].includes(b.type)) line([{ text: p.caption || p.name || p.url || '', styles: {}, href: p.url }], d, false);
    else if (t.length) line(b.type === 'heading' ? t.map((r) => ({ ...r, styles: { ...r.styles, bold: true } })) : b.type === 'checkListItem' ? [{ text: p.checked ? '☑ ' : '☐ ', styles: {} }, ...t] : b.type === 'numberedListItem' ? [{ text: `${num}. `, styles: {} }, ...t] : b.type === 'callout' ? [{ text: `${p.emoji || '✦'} `, styles: {} }, ...t] : t, d, ['bulletListItem', 'toggleListItem'].includes(b.type));
    walk(b.children, d + 1);
  } };
  walk(blocks);
  // several pictures never share a slide with each other
  const deck = slides.flatMap((s) => (s.pics.length > 1 ? [{ ...s, pics: s.pics.slice(0, 1) }, ...s.pics.slice(1).map((p) => ({ title: s.title, body: [], tables: [], pics: [p] }))] : [s]));

  const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
  const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
  const box = (X, Y, W, H) => `<a:xfrm><a:off x="${X}" y="${Y}"/><a:ext cx="${W}" cy="${H}"/></a:xfrm>`;
  const sp = (id, name, ph, xfrm, body) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr>${xfrm}</p:spPr><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody></p:sp>`;
  const files = {}, over = []; let media = 0;
  deck.forEach((s, i) => {
    const n = i + 1, rel = [['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']];
    const run = (r) => { let h = ''; if (webLink(r.href)) { h = `rId${rel.length + 1}`; rel.push([h, 'hyperlink', r.href, true]); } return `<a:r><a:rPr lang="${locale()}"${r.styles.bold ? ' b="1"' : ''}${r.styles.italic ? ' i="1"' : ''}${r.styles.strike ? ' strike="sngStrike"' : ''}${r.styles.underline ? ' u="sng"' : ''}>${h ? `<a:hlinkClick r:id="${h}"/>` : ''}</a:rPr><a:t>${x(r.text)}</a:t></a:r>`; };
    const par = (l, ppr = '') => `<a:p>${ppr}${l.map(run).join('')}</a:p>`;
    const half = s.pics.length && s.body.length;
    let shapes = sp(2, 'Title', 'type="title"', s.cover ? box(838200, 2300000, 10515600, 1900000) : '', par([{ text: s.title || 'Без названия', styles: {} }]));
    if (s.body.length) shapes += sp(3, 'Body', 'type="body" idx="1"', half ? box(838200, 1700000, 5100000, 4500000) : '', s.body.map((b) => par(b.list, b.bullet ? `<a:pPr marL="${342900 * (b.lvl + 1)}" indent="-285750" lvl="${b.lvl}"><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr>` : `<a:pPr marL="${342900 * b.lvl}" indent="0" lvl="${b.lvl}"><a:buNone/></a:pPr>`)).join(''));
    for (const im of s.pics) {
      const f = `i${++media}.${im.ext}`, id = `rId${rel.length + 1}`; rel.push([id, 'image', `../media/${f}`]); files[`ppt/media/${f}`] = im.data;
      const [X, W] = half ? [6250000, 5100000] : [838200, 10515600], k = Math.min(W / im.w, 4500000 / im.h), w = Math.round(im.w * k), h = Math.round(im.h * k);
      shapes += `<p:pic><p:nvPicPr><p:cNvPr id="4" name="${f}" descr="${x(im.alt)}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${box(Math.round(X + (W - w) / 2), Math.round(1700000 + (4500000 - h) / 2), w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    }
    for (const t of s.tables) {
      const c = Math.max(1, ...t.map((r) => r.length)), w = Math.floor(10515600 / c);
      shapes += `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="838200" y="1700000"/><a:ext cx="${w * c}" cy="${t.length * 430000}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${`<a:gridCol w="${w}"/>`.repeat(c)}</a:tblGrid>${t.map((r, ri) => `<a:tr h="430000">${Array.from({ length: c }, (_, k) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${par((r[k] || []).map((q) => ({ ...q, styles: { ...q.styles, bold: !ri || q.styles.bold } })))}</a:txBody><a:tcPr><a:solidFill><a:srgbClr val="${ri ? 'FFFFFF' : 'F5E4E2'}"/></a:solidFill></a:tcPr></a:tc>`).join('')}</a:tr>`).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    }
    files[`ppt/slides/slide${n}.xml`] = `${HEAD}<p:sld ${NS}><p:cSld><p:spTree>${GROUP}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    files[`ppt/slides/_rels/slide${n}.xml.rels`] = rels(rel);
    over.push([`ppt/slides/slide${n}.xml`, 'presentationml.slide']);
  });
  const ph = sp(2, 'Title', 'type="title"', box(838200, 420000, 10515600, 1050000), `<a:p><a:endParaRPr lang="${locale()}"/></a:p>`) + sp(3, 'Body', 'type="body" idx="1"', box(838200, 1700000, 10515600, 4500000), `<a:p><a:endParaRPr lang="${locale()}"/></a:p>`);
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', ln = `<a:ln w="9525">${fill}</a:ln>`, fx = '<a:effectStyle><a:effectLst/></a:effectStyle>', font = '<a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/>';
  const lv = (sz) => Array.from({ length: 5 }, (_, i) => `<a:lvl${i + 1}pPr><a:spcBef><a:spcPts val="700"/></a:spcBef><a:defRPr sz="${sz - i * 100}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl${i + 1}pPr>`).join('');
  return pack({
    '[Content_Types].xml': types([['ppt/presentation.xml', 'presentationml.presentation.main'], ['ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster'], ['ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout'], ['ppt/theme/theme1.xml', 'theme'], ...over]),
    '_rels/.rels': rels([['rId1', 'officeDocument', 'ppt/presentation.xml']]),
    'ppt/_rels/presentation.xml.rels': rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ...deck.map((_, i) => [`rId${i + 2}`, 'slide', `slides/slide${i + 1}.xml`])]),
    'ppt/presentation.xml': `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${deck.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('')}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/slideMasters/slideMaster1.xml': `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}${ph}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3600" b="1"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${lv(2000)}</p:bodyStyle><p:otherStyle/></p:txStyles></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']]),
    'ppt/slideLayouts/slideLayout1.xml': `${HEAD}<p:sldLayout ${NS} type="obj"><p:cSld name="GOMINI"><p:spTree>${GROUP}${ph}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
    'ppt/theme/theme1.xml': `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="GOMINI"><a:themeElements><a:clrScheme name="GOMINI">${Object.entries({ dk1: '241316', lt1: 'FDF9F7', dk2: '5A2430', lt2: 'F5E4E2', accent1: '8F1A2E', accent2: 'C23B4B', accent3: 'D98A5B', accent4: '6B7A8F', accent5: '5E8C6A', accent6: 'B08A3E', hlink: '9B1C31', folHlink: '6E4A52' }).map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join('')}</a:clrScheme><a:fontScheme name="GOMINI"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="GOMINI"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${ln.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${fx.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
    ...files,
  });
}

// ---------- iCalendar ----------
export function toIcs({ title, items }) {
  const e = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, '\\$&');
  const day = (s, n = 0) => new Date(Date.parse(`${s.slice(0, 10)}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  const utc = (v) => `${instant(v).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
  const fold = (l) => { // 75 bytes a line, never inside a character
    let out = '', n = 0;
    for (const c of l) { const b = strToU8(c).length; if (n + b > 73) { out += '\r\n '; n = 1; } out += c; n += b; }
    return out;
  };
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GOMINI STUDIO//RU', `X-WR-CALNAME:${e(title)}`];
  for (const i of items) {
    const allDay = i.allDay || i.start.length === 10;
    lines.push('BEGIN:VEVENT', `UID:${i.id}@gomini-studio`, `DTSTAMP:${utc(new Date())}`, `SUMMARY:${e(i.title || 'Без названия')}`,
      ...(allDay ? [`DTSTART;VALUE=DATE:${day(i.start)}`, `DTEND;VALUE=DATE:${day(i.end || i.start, 1)}`] : [`DTSTART:${utc(i.start)}`, ...(i.end && instant(i.end) > instant(i.start) ? [`DTEND:${utc(i.end)}`] : [])]),
      ...(i.notes ? [`DESCRIPTION:${e(i.notes)}`] : []), 'END:VEVENT');
  }
  return `${[...lines, 'END:VCALENDAR'].map(fold).join('\r\n')}\r\n`;
}
