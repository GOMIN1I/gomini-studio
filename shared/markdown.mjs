// Markdown <-> BlockNote blocks. Used by the MCP server so Claude can read and write pages as text.
// Supported: headings, paragraphs, bullets, numbers, checklists, toggles, quotes, callouts,
// code, dividers, images / video / audio / files, embeds and inline databases.

const VIDEO = /\.(mp4|mov|webm|m4v)(\?|$)/i;
const AUDIO = /\.(mp3|wav|m4a|ogg|aac|flac)(\?|$)/i;
const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|heic)(\?|$)/i;

let n = 0;
const uid = () => `b${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------- inline ----------
export function parseInline(text) {
  const out = [];
  const re = /(\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_]+)_|~~([^~]+)~~|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let last = 0, m;
  const push = (t, styles = {}) => { if (t) out.push({ type: 'text', text: t, styles }); };
  while ((m = re.exec(text))) {
    push(text.slice(last, m.index));
    if (m[2] || m[3]) push(m[2] || m[3], { bold: true });
    else if (m[4] || m[5]) push(m[4] || m[5], { italic: true });
    else if (m[6]) push(m[6], { strike: true });
    else if (m[7]) push(m[7], { code: true });
    else if (m[8]) out.push({ type: 'link', href: m[9], content: [{ type: 'text', text: m[8], styles: {} }] });
    last = re.lastIndex;
  }
  push(text.slice(last));
  return out;
}

function inlineToMd(content) {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (content.type === 'tableContent') return (content.rows || []).map((r) => r.cells.map(cellMd).join(' ')).join(' ');
  return content.map((c) => {
    if (c.type === 'link') return `[${inlineToMd(c.content)}](${c.href})`;
    if (c.type !== 'text') return c.text || '';
    let t = c.text || '';
    const s = c.styles || {};
    if (s.code) t = '`' + t + '`';
    if (s.bold) t = `**${t}**`;
    if (s.italic) t = `*${t}*`;
    if (s.strike) t = `~~${t}~~`;
    return t;
  }).join('');
}

const cellMd = (c) => inlineToMd(Array.isArray(c) || typeof c === 'string' ? c : c?.content).replace(/\n/g, ' ').replace(/\|/g, '\\|');
const splitRow = (l) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
const TABLE_RULE = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;

// ---------- markdown -> blocks ----------
function mediaBlock(caption, url) {
  const type = VIDEO.test(url) ? 'video' : AUDIO.test(url) ? 'audio' : IMAGE.test(url) || url.startsWith('/media/') ? 'image' : 'file';
  return { id: uid(), type, props: { url, caption: caption || '', name: caption || url.split('/').pop() }, children: [] };
}

export function markdownToBlocks(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const root = [];
  const stack = [{ indent: -1, children: root }];
  let i = 0;

  const parentFor = (indent) => {
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
    return stack[stack.length - 1].children;
  };

  while (i < lines.length) {
    const raw = lines[i];
    if (!raw.trim()) { i++; stack.length = 1; continue; }
    const indent = raw.match(/^\s*/)[0].replace(/\t/g, '  ').length;
    const line = raw.trim();
    let block = null;
    let nestable = false;

    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) body.push(lines[i++]);
      i++;
      parentFor(indent).push({ id: uid(), type: 'codeBlock', props: { language: lang || 'text' }, content: [{ type: 'text', text: body.join('\n'), styles: {} }], children: [] });
      continue;
    }

    if (line.includes('|') && lines[i + 1]?.includes('|') && TABLE_RULE.test(lines[i + 1].trim())) {
      const head = splitRow(line);
      const body = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) body.push(splitRow(lines[i++]));
      const cells = (r) => ({ cells: head.map((_, k) => parseInline(r[k] || '')) });
      parentFor(indent).push({ id: uid(), type: 'table', props: {}, content: { type: 'tableContent', columnWidths: head.map(() => null), headerRows: 1, rows: [cells(head), ...body.map(cells)] }, children: [] });
      continue;
    }

    let m;
    if ((m = line.match(/^(#{1,6})\s+(.*)$/))) block = { type: 'heading', props: { level: Math.min(m[1].length, 3) }, content: parseInline(m[2]) };
    else if (/^(-{3,}|\*{3,})$/.test(line)) block = { type: 'divider', props: {} };
    else if ((m = line.match(/^[-*]\s+\[( |x|X)\]\s*(.*)$/))) { block = { type: 'checkListItem', props: { checked: m[1] !== ' ' }, content: parseInline(m[2]) }; nestable = true; }
    else if ((m = line.match(/^[-*+]\s+(.*)$/))) { block = { type: 'bulletListItem', props: {}, content: parseInline(m[1]) }; nestable = true; }
    else if ((m = line.match(/^\d+[.)]\s+(.*)$/))) { block = { type: 'numberedListItem', props: {}, content: parseInline(m[1]) }; nestable = true; }
    else if ((m = line.match(/^>\s*\[!(\S+)\]\s*(.*)$/))) block = { type: 'callout', props: { emoji: /\p{Extended_Pictographic}/u.test(m[1]) ? m[1] : '✦', color: 'red' }, content: parseInline(m[2]) };
    else if ((m = line.match(/^>>\s*(.*)$/))) { block = { type: 'toggleListItem', props: {}, content: parseInline(m[1]) }; nestable = true; }
    else if ((m = line.match(/^>\s?(.*)$/))) block = { type: 'quote', props: {}, content: parseInline(m[1]) };
    else if ((m = line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/))) block = mediaBlock(m[1], m[2]);
    else if ((m = line.match(/^::database\[([^\]\s]+)(?:\s+([^\]]+))?\]$/))) {
      const [view, filt] = (m[2] || '').trim().split('|');
      const [fp, ...fv] = (filt || '').split('=');
      block = { type: 'dbview', props: { dbId: m[1], viewId: (view || '').trim(), filterProp: (fp || '').trim(), filterValue: fv.join('=').trim() } };
    }
    else if ((m = line.match(/^::embed\[([^\]]+)\]$/))) block = { type: 'embed', props: { url: m[1].trim() } };
    else block = { type: 'paragraph', props: {}, content: parseInline(line) };

    block.id = uid();
    block.children = [];
    parentFor(indent).push(block);
    if (nestable) stack.push({ indent, children: block.children });
    i++;
  }
  return root;
}

// ---------- blocks -> markdown ----------
export function blocksToMarkdown(blocks, depth = 0) {
  const pad = '  '.repeat(depth);
  const out = [];
  let num = 0;
  for (const b of blocks || []) {
    const p = b.props || {};
    const text = inlineToMd(b.content);
    if (b.type !== 'numberedListItem') num = 0;
    switch (b.type) {
      case 'heading': out.push(`${pad}${'#'.repeat(p.level || 1)} ${text}`); break;
      case 'bulletListItem': out.push(`${pad}- ${text}`); break;
      case 'numberedListItem': out.push(`${pad}${++num}. ${text}`); break;
      case 'checkListItem': out.push(`${pad}- [${p.checked ? 'x' : ' '}] ${text}`); break;
      case 'toggleListItem': out.push(`${pad}>> ${text}`); break;
      case 'quote': out.push(`${pad}> ${text}`); break;
      case 'callout': out.push(`${pad}> [!${p.emoji || '✦'}] ${text}`); break;
      case 'codeBlock': out.push(`${pad}\`\`\`${p.language || ''}\n${text}\n${pad}\`\`\``); break;
      case 'table': {
        const rows = (b.content?.rows || []).map((r) => `${pad}| ${r.cells.map(cellMd).join(' | ')} |`);
        if (rows.length) rows.splice(1, 0, `${pad}|${' --- |'.repeat(b.content.rows[0].cells.length)}`);
        out.push(rows.join('\n'));
        break;
      }
      case 'divider': out.push(`${pad}---`); break;
      case 'image': case 'video': case 'audio': case 'file': out.push(`${pad}![${p.caption || p.name || ''}](${p.url || ''})`); break;
      case 'dbview': out.push(`${pad}::database[${p.dbId}${p.viewId || p.filterProp ? ' ' + (p.viewId || '') : ''}${p.filterProp ? `|${p.filterProp}=${p.filterValue}` : ''}]`); break;
      case 'embed': out.push(`${pad}::embed[${p.url}]`); break;
      default: out.push(`${pad}${text}`);
    }
    if (b.children?.length) out.push(blocksToMarkdown(b.children, depth + 1));
    if (depth === 0 && !/ListItem$/.test(b.type)) out.push('');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
}

export function plainText(blocks) {
  const parts = [];
  const walk = (bs) => bs?.forEach((b) => { const t = inlineToMd(b.content); if (t) parts.push(t); walk(b.children); });
  walk(blocks);
  return parts.join(' ');
}
