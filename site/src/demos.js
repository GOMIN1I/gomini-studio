import * as Y from 'yjs';
import { parseText, parseLine } from '../../web/src/capture.js';
import { fmtDate } from '../../web/src/util.js';
import { startSilk } from '../../web/src/silk.js';
import { ACCENTS, FONTS, LOOKS, PAPERS, fontCss, inkOn, lookCss, surfaces } from '../../web/src/pagestyle.js';
import { bind, makeAccount, makeChatKey, newId, open, openChatKey, seal } from '../../web/src/hub-crypto.js';
import logo from './logo.json';

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
/** el('li.done', {title}, child, 'text') */
export const el = (tag, props = {}, ...kids) => { const [name, ...cls] = tag.split('.'), n = document.createElement(name); if (cls.length) n.className = cls.join(' '); for (const [k, v] of Object.entries(props)) { if (k in n && k !== 'list') n[k] = v; else n.setAttribute(k, v); } n.append(...kids.filter((x) => x != null)); return n; };
export const calm = matchMedia('(prefers-reduced-motion: reduce)');
const seen = (n, f, o = {}) => { const io = new IntersectionObserver((es) => { for (const e of es) f(e.isIntersecting, io); }, o); io.observe(n); return io; };

// ---------- the logo: the hole gives the letters back ----------
for (const n of $$('[data-logo]')) {
  const big = n.dataset.logo === 'big';
  n.innerHTML = `<svg viewBox="60 100 3519 1010" aria-hidden="true"${big ? ' class="alive"' : ''}><path d="${logo.g}"/>${['m', 'i', 'n', 'j'].map((k, i) => `<path class="l" style="--i:${i}" d="${logo[k]}"/>`).join('')}<path d="${logo.o}"/><path class="c" d="${logo.c}"/></svg>`;
}
for (const c of $$('.silk')) {
  let silk = null;
  seen(c, (on) => { if (on && !silk) silk = startSilk(c, { still: calm.matches }); else if (!on && silk) { silk.stop?.(); silk = null; } });
}

// ---------- the Line ----------
const KIND = { event: ['Calendar'], task: ['Tasks'], expense: ['Money'], income: ['Money'], idea: ['Vault'], page: ['Pages'] };
const money = (x) => `${x.kind === 'income' ? '+' : '−'}$${x.amount.toLocaleString('en-US')}`;
const when = (x) => (x.start ? `${fmtDate(x.start)}–${x.end.slice(11, 16)}` : x.date ? fmtDate(x.date) : '');
export const caughtRow = (x) => el('li', {}, el('b', {}, x.title), el('span', {}, [KIND[x.kind][0], when(x)].filter(Boolean).join(', ')), x.amount != null ? el('em', {}, money(x)) : null);
{
  const input = $('#line-in'), out = $('#line-out'), add = $('#line-add'), shelves = $('#shelves');
  const SAY = ['Call with Anna tomorrow at 3 pm\nCoffee $4', 'Dinner on Friday from 6 pm to 8 pm\nIdea: a film about a night bakery', 'Hand in the report in 2 days\nReceived $900 for the website'];
  const names = ['Calendar', 'Tasks', 'Money', 'Vault'], count = {};
  shelves.append(...names.map((n) => el('div', { 'data-shelf': n }, el('b', {}, '0'), el('span', {}, n))));
  let items = [], touched = false, timer = 0, turn = 0;
  const show = () => { items = parseText(input.value); out.replaceChildren(...items.map(caughtRow)); add.disabled = !items.length; };
  const put = (x) => { const n = KIND[x.kind][0], s = $(`[data-shelf="${n}"]`, shelves); if (!s) return; count[n] = (count[n] || 0) + 1; $('b', s).textContent = count[n]; s.classList.remove('hit'); void s.offsetWidth; s.classList.add('hit'); };
  const commit = () => { if (!items.length) return; items.forEach(put); $('#line-hint').textContent = `${items.length === 1 ? 'Filed' : `${items.length} filed`}. In the app this is ⌘J from anywhere.`; input.value = ''; show(); };
  const stop = () => { touched = true; clearTimeout(timer); };
  input.addEventListener('pointerdown', stop); input.addEventListener('focus', stop); input.addEventListener('input', () => { stop(); show(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); commit(); } });
  add.addEventListener('click', () => { stop(); commit(); input.focus({ preventScroll: true }); });
  // it types by itself until somebody touches it; one round of examples, then it rests
  const type = (text, i = 0) => { if (touched) return; input.value = text.slice(0, i); show(); if (i < text.length) timer = setTimeout(type, 34, text, i + 1); else if (++turn < SAY.length) timer = setTimeout(() => { if (!touched) { items.forEach(put); type(SAY[turn]); } }, 2600); };
  if (calm.matches) { input.value = SAY[0]; show(); } else { show(); timer = setTimeout(type, 1500, SAY[0]); }
}

// ---------- one scene: a letter comes back ----------
{
  const reel = $('#reel'), play = $('#reel-play'), sound = $('#reel-sound'), film = $('#film'), whole = $('video', film); let held = calm.matches;
  const label = () => { play.textContent = reel.paused ? 'Play' : 'Pause'; };
  for (const e of ['play', 'pause']) reel.addEventListener(e, label);
  play.onclick = () => { held = !reel.paused; if (held) reel.pause(); else reel.play(); };
  sound.onclick = () => { reel.muted = !reel.muted; sound.textContent = reel.muted ? 'Sound on' : 'Sound off'; sound.setAttribute('aria-pressed', !reel.muted); if (!reel.muted) { held = false; reel.currentTime = 0; reel.play(); } };
  seen(reel, (on) => { if (!on) reel.pause(); else if (!held && !film.open) reel.play().catch(() => {}); }, { threshold: 0.35 });
  $('#film-open').onclick = () => { reel.pause(); whole.src ||= './video/morrow-film.mp4'; film.showModal(); whole.play().catch(() => {}); };
  film.addEventListener('close', () => { whole.pause(); if (!held) reel.play().catch(() => {}); });
  film.addEventListener('click', (e) => { if (e.target === film) film.close(); });

  const form = $('#back'), input = $('#back-in'), list = $('#today-list'), box = $('#today');
  const land = (x) => { const time = x.start?.length > 10 ? x.start.slice(11, 16) : null; $('#today-empty').hidden = true; list.prepend(el('li', {}, el('label', {}, el('input', { type: 'checkbox' }), el('span', {}, x.title)), time ? el('time', {}, time) : null)); while (list.children.length > 4) list.lastChild.remove(); };
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); const items = parseText(input.value); if (!items.length) { input.focus(); return; }
    input.value = '';
    for (const x of items.slice(0, 3)) {
      if (calm.matches) { land(x); continue; }
      const a = input.getBoundingClientRect(), b = box.getBoundingClientRect(), c = form.parentElement.getBoundingClientRect();
      const letter = el('div.letter', {}, el('span', {}, 'To: you.\nFrom: you.'), el('b', {}, x.title)); form.parentElement.append(letter);
      const at = (r, dx, dy) => `translate(${r.left - c.left + r.width * dx}px,${r.top - c.top + r.height * dy}px) translate(-50%,-50%)`;
      const from = at(a, 0.4, 0.5), to = at(b, 0.4, 0.45), up = `translate(${(a.left + b.left) / 2 - c.left + a.width * 0.45}px,${Math.min(a.top, (a.top + b.top) / 2) - c.top - 70}px) translate(-50%,-50%)`;
      await letter.animate([{ transform: `${from} scale(.5)`, opacity: 0 }, { transform: `${from} rotate(-5deg)`, opacity: 1, offset: 0.22 }, { transform: `${up} rotate(6deg)`, offset: 0.62 }, { transform: `${to} rotate(-1deg)`, opacity: 1, offset: 0.9 }, { transform: `${to} scale(.96)`, opacity: 0 }], { duration: 1150, easing: 'cubic-bezier(.35,.1,.25,1)' }).finished;
      letter.remove(); land(x);
    }
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
}

// ---------- screens ----------
{
  const T = [
    ['Home', { img: 'home' }, 'What’s happening now, this month’s money, your audience and the project you care about most.'],
    ['The Line', { video: 'line' }, 'Press ⌘J anywhere and write several things at once. Each line shows where it will land before you save it.'],
    ['Calendar', { img: 'calendar' }, 'Events and dated tasks share one week. Drag to move, tick to finish.'],
    ['Databases', { img: 'content' }, 'Boards, tables, galleries, lists, timelines and charts over the same rows.'],
    ['Studio', { img: 'studio' }, 'Followers and views for your YouTube, Telegram, TikTok and Instagram channels, day by day.'],
    ['Phone', { phones: ['m-home', 'm-tasks', 'm-script'] }, 'The iPhone app has everything the Mac has, laid out for one thumb.'],
  ];
  const tabs = $('#tour-tabs'), shot = $('#tour-shot'), cap = $('#tour-cap');
  shot.setAttribute('role', 'tabpanel');
  const pick = (i, focus) => {
    const [name, m, text] = T[i];
    $$('button', tabs).forEach((b, k) => { b.setAttribute('aria-selected', k === i); b.tabIndex = k === i ? 0 : -1; if (focus && k === i) b.focus(); });
    const node = m.video ? el('video', { muted: true, playsInline: true, controls: true, preload: 'none', poster: `./video/${m.video}.webp`, src: `./video/${m.video}.mp4`, 'aria-label': 'Screen recording: three lines typed and filed' })
      : m.img ? el('img', { sizes: '(max-width:1240px) 100vw, 1180px', srcset: `./img/${m.img}-s.webp 1000w, ./img/${m.img}.webp 2000w`, src: `./img/${m.img}.webp`, width: 2000, height: 1250, alt: `${name} in the app` })
        : el('div.phones', {}, ...m.phones.map((p) => el('img', { src: `./img/${p}.webp`, width: 780, height: 1691, alt: 'GOMINI STUDIO on iPhone' })));
    shot.replaceChildren(node); shot.setAttribute('aria-label', name); cap.textContent = text;
    if (m.video && !calm.matches) seen(node, (on) => (on ? node.play().catch(() => {}) : node.pause()), { threshold: 0.4 });
  };
  T.forEach(([name], i) => tabs.append(el('button', { type: 'button', role: 'tab', onclick: () => pick(i) }, name)));
  tabs.addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; e.preventDefault(); pick(($$('button', tabs).findIndex((b) => b.tabIndex === 0) + d + T.length) % T.length, true); });
  pick(0);
}

// ---------- style ----------
{
  const box = $('#look'), looks = $('#looks'), heads = $('#heads'), GRAD = { 'grad:night': 'night', 'grad:moss': 'moss' }, BASE = { 'grad:night': '#0c1030', 'grad:moss': '#1b2417' };
  let look = {}, wall = null;
  const radio = (host, list, make, choose) => { const bs = list.map((v) => { const b = make(v); b.type = 'button'; b.setAttribute('role', 'radio'); b.addEventListener('click', () => choose(v)); return b; }); host.append(...bs);
    host.addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const i = (bs.indexOf(document.activeElement) + d + bs.length) % bs.length; bs[i].focus(); choose(list[i]); });
    return (is) => { let any = false; bs.forEach((b, i) => { const on = is(list[i]); any ||= on; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }); if (!any) bs[0].tabIndex = 0; }; };
  const paint = () => {
    const l = { ...look, paper: look.paper || (wall ? BASE[wall] : '#170b0e') }, { vars, tone } = lookCss(l, false);
    for (const k of ['--font-sans', '--font-display']) box.style.removeProperty(k);
    for (const [k, v] of Object.entries({ ...surfaces(l.paper, l.ink), ...vars, '--accent': l.accent, '--on-accent': inkOn(l.accent) })) box.style.setProperty(k, v);
    box.style.colorScheme = tone; box.dataset.wall = wall ? GRAD[wall] : ''; box.dataset.size = look.size || ''; box.dataset.head = look.head || '';
    heads.value = look.head || 'system'; mark();
  };
  const mLook = radio(looks, LOOKS, ([name, l, w]) => { const paper = l.paper || (w ? BASE[w] : '#170b0e'), b = el('button', {}, name); b.style.cssText = `background:${paper};color:${l.ink || surfaces(paper)['--text']};font-family:${fontCss(l.head) || 'inherit'};--dot:${l.accent}`; b.dataset.head = l.head || ''; return b; }, ([, l, w]) => { look = { ...l }; wall = w; paint(); });
  const NAMES = { [ACCENTS]: 'Crimson,Coral,Orange,Mustard,Leaf,Jade,Sky,Blue,Violet,Orchid,Pink,Sand', [PAPERS]: 'Cream,Parchment,Blush,Mint,Ice,Lilac,Graphite,Wine,Navy,Forest,Coffee,Black' };
  const sw = (list) => (v) => { const n = NAMES[list].split(',')[list.indexOf(v)], b = el('button', { title: n, 'aria-label': n }); b.style.background = v; return b; };
  const mAcc = radio($('#accents'), ACCENTS, sw(ACCENTS), (accent) => { look = { ...look, accent }; paint(); });
  const mPap = radio($('#papers'), PAPERS, sw(PAPERS), (paper) => { look = { ...look, paper, ink: undefined }; wall = null; paint(); });
  const mark = () => { mLook(([, l, w]) => w === wall && l.accent === look.accent && l.paper === look.paper && l.head === look.head); mAcc((v) => v === look.accent); mPap((v) => v === look.paper); };
  heads.append(...FONTS.map(([id, name]) => el('option', { value: id }, name))); heads.addEventListener('change', () => { look = { ...look, head: heads.value }; paint(); });
  [, look, wall] = LOOKS[1]; look = { ...look }; paint();
}

// ---------- people: the app's encryption, in this tab ----------
{
  const M = $('#msgs-m'), A = $('#msgs-a'), C = $('#cipher'), input = $('#say-in'), thread = newId();
  const card = (x) => el('div.card', {}, el('b', {}, x.title), el('span', {}, [KIND[x.kind][0], when(x)].filter(Boolean).join(', ')), x.amount != null ? el('em', {}, money(x)) : null);
  const bubble = (host, text, mine) => { const x = parseLine(text), asCard = x.kind === 'event' || (x.kind === 'task' && x.date), n = el(mine ? 'div.b.mine' : 'div.b', {}, asCard ? card(x) : text);
    if (asCard && !mine) { const b = el('button.btn.small', { type: 'button' }, x.kind === 'event' ? 'Add to calendar' : 'Add to tasks'); b.onclick = () => { b.textContent = 'Added'; b.disabled = true; }; $('.card', n).append(b); }
    host.append(n); while (host.children.length > 4) host.firstChild.remove(); };
  let keys;
  const ready = () => (keys ??= (async () => { // two accounts, one chat: the same steps as in the app
    const [m, a] = await Promise.all([makeAccount('mark', newId()), makeAccount('anna', newId())]);
    const { key, keys: wrapped } = await makeChatKey(m.priv, thread, [{ id: 'mark', pub: m.send.pub }, { id: 'anna', pub: a.send.pub }]);
    return { mark: key, anna: await openChatKey(a.priv, thread, 'anna', m.send.pub, wrapped.find((k) => k.user === 'anna').key) };
  })());
  let queue = Promise.resolve();
  const say = (text) => (queue = queue.then(async () => {
    const k = await ready(), m = { thread, sender: 'mark', id: newId() }, ct = await seal(k.mark, { t: 'text', text }, bind(m));
    bubble(M, text, true);
    C.replaceChildren(el('dl', {}, el('dt', {}, 'from'), el('dd', {}, '@mark'), el('dt', {}, 'to'), el('dd', {}, '@anna'), el('dt', {}, 'at'), el('dd', {}, new Date().toTimeString().slice(0, 8)), el('dt', {}, 'text'), el('dd.ct', {}, ct)));
    if (!calm.matches) C.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 320 });
    bubble(A, (await open(k.anna, ct, bind(m))).text, false);
  }).catch((e) => { C.textContent = 'This browser can’t run the encryption demo.'; console.error(e); }));
  $('#say').addEventListener('submit', (e) => { e.preventDefault(); const t = input.value.trim() || input.placeholder; input.value = ''; say(t); });
  seen($('#people .wire'), (on, io) => { if (on) { io.disconnect(); say('Almost done, only the music is left'); say('Friday at 5 pm music call'); } }, { rootMargin: '200px' });
}

// ---------- files ----------
{
  const drop = $('#drop'), out = $('#file-out'), SAMPLE = '# Night Bakery\n\nA short film about one kitchen.\n\n## On set\n\n- [x] Storyboard\n- [ ] The oven take\n- [ ] Ask Leo for flour\n\n| What | Who |\n| --- | --- |\n| Lights | Anna |\n| Aprons | Mark |\n';
  const save = (name, body, type) => { const a = el('a', { href: URL.createObjectURL(new Blob([body], { type })), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  const csv = (t) => t.trim().split(/\r?\n/).map((l) => (l.match(/("([^"]|"")*"|[^,;\t]*)([,;\t]|$)/g) || []).map((c) => c.replace(/[,;\t]$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')).slice(0, l.split(/[,;\t]/).length));
  const grid = (rows) => el('table', {}, ...rows.slice(0, 7).map((r, i) => el('tr', {}, ...r.slice(0, 5).map((c) => el(i ? 'td' : 'th', {}, c == null ? '' : typeof c === 'object' ? String(c.wall || c.text || '') : String(c))))));
  async function read(file) {
    const ext = file.name.split('.').pop().toLowerCase(), title = file.name.replace(/\.[^.]+$/, ''), R = await import('../../web/src/office-read.js'), md = await import('../../shared/markdown.mjs');
    const bytes = async () => new Uint8Array(await file.arrayBuffer());
    if (/^(docx|docm|odt|pptx|pptm)$/.test(ext)) { const d = (ext === 'odt' ? R.readOdt : ext[0] === 'd' ? R.readDocx : R.readPptx)(await bytes()); return { title: d.title || title, blocks: d.blocks, kind: 'a page' }; }
    if (/^(xlsx|xlsm|ods|csv|tsv)$/.test(ext)) { const rows = /sv$/.test(ext) ? csv(await file.text()) : (ext === 'ods' ? R.readOds : R.readXlsx)(await bytes())[0]?.rows || []; return { title, rows, kind: 'a database' }; }
    if (ext === 'ics') { const d = R.readIcs(await file.text()); return { title: d.name || title, rows: [['Event', 'When'], ...d.events.map((e) => [e.title, fmtDate(e.start)])], kind: 'a calendar' }; }
    if (/^(md|markdown|txt)$/.test(ext)) { const t = await file.text(), h = t.match(/^# (.+)\n*/); return { title: h ? h[1] : title, blocks: md.markdownToBlocks(h ? t.slice(h[0].length) : t), kind: 'a page' }; }
    return { title: file.name, file, kind: 'an attachment' };
  }
  const view = async (d) => {
    const W = await import('../../web/src/office-write.js'), md = await import('../../shared/markdown.mjs'), name = d.title.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 60) || 'page';
    const O = 'application/vnd.openxmlformats-officedocument.', btns = [];
    if (d.blocks) btns.push(['Word', () => save(`${name}.docx`, W.toDocx({ title: d.title, blocks: d.blocks }), `${O}wordprocessingml.document`)], ['PowerPoint', () => save(`${name}.pptx`, W.toPptx({ title: d.title, blocks: d.blocks }), `${O}presentationml.presentation`)], ['Markdown', () => save(`${name}.md`, `# ${d.title}\n\n${md.blocksToMarkdown(d.blocks)}`, 'text/markdown')]);
    if (d.rows) btns.push(['Excel', () => save(`${name}.xlsx`, W.toXlsx({ title: d.title, cols: (d.rows[0] || []).map((c, i) => ({ id: String(i), name: String(c ?? ''), type: i ? 'text' : 'title' })), rows: d.rows.slice(1).map((r) => r.map((c) => (c == null ? '' : typeof c === 'object' ? String(c.wall || '') : c))) }), `${O}spreadsheetml.sheet`)]);
    const body = d.rows ? grid(d.rows) : d.blocks ? el('div.md', {}) : null;
    if (d.blocks) { let left = 9; for (const b of d.blocks) { if (!left--) break; const t = b.content?.rows ? null : md.plainText([b]).trim(); if (b.content?.rows) body.append(grid(b.content.rows.map((r) => r.cells.map((c) => md.plainText([{ type: 'paragraph', content: c.content || c }]))))); else if (t) body.append(b.type === 'heading' ? el('h4', {}, t) : el(b.type === 'checkListItem' ? `p.ck${b.props?.checked ? '.on' : ''}` : 'p', {}, t.replace(/^\[[ x]\]\s*/, ''))); } }
    if (d.file?.type.startsWith('image/')) { const i = el('img', { alt: d.file.name, src: URL.createObjectURL(d.file) }); out.replaceChildren(i); }
    out.replaceChildren(...[el('button.x', { type: 'button', 'aria-label': 'Close', onclick: () => { out.hidden = true; $('#file-demo').focus(); } }), el('p.fine', {}, `Became ${d.kind}`), el('h3', {}, d.title), body, d.file?.type.startsWith('image/') ? el('img', { alt: d.file.name, src: URL.createObjectURL(d.file) }) : null, btns.length ? el('div.row', {}, el('span', {}, 'Take it out as'), ...btns.map(([t, f]) => el('button.btn.small', { type: 'button', onclick: f }, t))) : el('p', {}, 'The app keeps it on the page as is.')].filter(Boolean));
    out.hidden = false; if (!calm.matches) out.animate([{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.2,.8,.2,1)' });
  };
  /** the file falls into the hole (47.5% across, 54.5% down the photo), then its contents come out */
  const fall = async (label, x, y) => {
    if (calm.matches) return;
    const img = $('img', drop).getBoundingClientRect(), r = drop.getBoundingClientRect(), k = Math.max(img.width / 1080, img.height / 1345), px = parseFloat(getComputedStyle($('img', drop)).objectPosition) / 100;
    const hx = img.left - r.left + (img.width - 1080 * k) * px + 1080 * k * 0.492, hy = img.top - r.top + (img.height - 1345 * k) * 0.5 + 1345 * k * 0.545;
    const f = el('div.falling', {}, label); drop.append(f);
    await f.animate([{ transform: `translate(${x}px,${y}px) translate(-50%,-50%)` }, { transform: `translate(${hx}px,${hy - 30}px) translate(-50%,-50%) rotate(-7deg) scale(.7)`, offset: 0.7 }, { transform: `translate(${hx}px,${hy + 10}px) translate(-50%,-50%) rotate(4deg) scale(.04)`, opacity: 0.4 }], { duration: 820, easing: 'cubic-bezier(.5,0,.75,.4)' }).finished; f.remove();
  };
  const take = async (file, x = 120, y = 120) => { out.hidden = true; try { const d = await read(file); await fall(file.name, x, y); await view(d); } catch (e) { await view({ title: file.name, file: { type: '' }, kind: 'an attachment' }); console.warn(e); } };
  const spot = (n) => { const a = n.getBoundingClientRect(), b = drop.getBoundingClientRect(); return [a.left - b.left + a.width / 2, a.top - b.top]; };
  $('#file-in').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) take(f, ...spot(e.target.parentElement)); e.target.value = ''; });
  $('#file-demo').addEventListener('click', (e) => take(new File([SAMPLE], 'night-bakery.md'), ...spot(e.currentTarget)));
  for (const t of ['dragenter', 'dragover']) drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', (e) => { if (!drop.contains(e.relatedTarget)) drop.classList.remove('over'); });
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); const r = drop.getBoundingClientRect(); if (e.dataTransfer.files[0]) take(e.dataTransfer.files[0], e.clientX - r.left, e.clientY - r.top); });
}

// ---------- together ----------
{
  const vs = $$('#duo video'), btn = $('#duo-btn');
  const label = () => { btn.textContent = vs.some((v) => !v.paused && !v.ended) ? 'Pause' : 'Play both windows'; };
  const play = () => { if (vs.some((v) => v.ended)) vs.forEach((v) => { v.currentTime = 0; }); return Promise.all(vs.map((v) => v.play())).catch(() => {}); };
  vs.forEach((v) => ['play', 'pause', 'ended'].forEach((e) => v.addEventListener(e, label)));
  btn.addEventListener('click', () => (vs.some((v) => !v.paused && !v.ended) ? vs.forEach((v) => v.pause()) : play()));
  if (!calm.matches) seen($('#duo'), (on, io) => { if (on) { io.disconnect(); play(); } }, { threshold: 0.5 });

  const D = [new Y.Doc(), new Y.Doc()], pads = [$('#pad-m'), $('#pad-a')], net = $('#net'), say = $('#net-say'); let online = true;
  D[0].getText('t').insert(0, 'Shopping for Friday\nBread\nOlives'); Y.applyUpdate(D[1], Y.encodeStateAsUpdate(D[0]));
  const relay = (i) => D[i].on('update', (u, from) => { if (online && from !== 'net') Y.applyUpdate(D[1 - i], u, 'net'); });
  pads.forEach((p, i) => {
    const t = D[i].getText('t'); p.value = t.toString(); relay(i);
    p.addEventListener('input', () => { // only the changed stretch goes into the document
      const a = t.toString(), b = p.value; let s = 0, e = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
      D[i].transact(() => { t.delete(s, a.length - s - e); t.insert(s, b.slice(s, b.length - e)); });
      if (!online) say.textContent = 'Offline. The two sides differ now';
    });
    t.observe((ev, tr) => { if (tr.origin !== 'net') return; let at = p.selectionStart, k = 0; for (const d of ev.delta) { if (d.retain) k += d.retain; else if (d.insert) { if (k <= at) at += d.insert.length; k += d.insert.length; } else if (d.delete && k < at) at -= Math.min(d.delete, at - k); } const on = document.activeElement === p; p.value = t.toString(); if (on) p.setSelectionRange(at, at); });
  });
  net.addEventListener('click', () => {
    online = !online; net.setAttribute('aria-pressed', !online); net.textContent = online ? 'Go offline' : 'Reconnect'; $('.offline').classList.toggle('off', !online);
    if (online) { const [x, y] = D.map((d) => Y.encodeStateAsUpdate(d)); Y.applyUpdate(D[1], x, 'net'); Y.applyUpdate(D[0], y, 'net'); say.textContent = 'Connected. Both edits are in both places'; } else say.textContent = 'Offline. Type on both sides';
  });
}

// ---------- the nav gets a background once the hero is gone ----------
seen($('#top'), (on) => $('#nav').classList.toggle('solid', !on), { rootMargin: '-80px 0px 0px' });
