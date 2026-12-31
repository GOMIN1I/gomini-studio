import { Ic } from './icons.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs, filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core';
import { withCollaboration } from '@blocknote/core/yjs';
import { SideMenuExtension } from '@blocknote/core/extensions';
import { ru } from '@blocknote/core/locales';
import { useCreateBlockNote, createReactBlockSpec, SuggestionMenuController, getDefaultReactSlashMenuItems, BlockColorsItem, DragHandleMenu, FormattingToolbarController, RemoveBlockItem, SideMenu, SideMenuController, TableColumnHeaderItem, TableRowHeaderItem, useBlockNoteEditor, useComponentsContext, useExtensionState } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/mantine';
import '@blocknote/mantine/style.css';
import { api, store, debounce, go, toast, refreshTree } from '../api.js';
import { makeBase, plan } from '../tobase.js';
import { resolveFile, toLocal, toShared, uploadShared } from '../live.js';
import { TextToolbar, textStyles } from './TextStyle.jsx';
import { Database } from './db/Database.jsx';
import { embedUrl } from '../util.js';
import { Popover, usePop, EmojiPicker } from './ui.jsx';

// ---------- custom blocks ----------
const CALLOUT_COLORS = ['red', 'yellow', 'green', 'blue', 'purple', 'gray'];
function CalloutView({ block, editor, contentRef }) {
  const pop = usePop();
  const { emoji, color } = block.props;
  return (
    <div className={`callout cc-${color}`}>
      <button className="callout-emoji" contentEditable={false} aria-label="Сменить значок выноски" onClick={pop.toggle}>{emoji}</button>
      <div className="callout-text" ref={contentRef} />
      <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={300}>
        <div className="callout-colors">
          {CALLOUT_COLORS.map((c) => <button key={c} className={`cdot cc-${c} ${c === color ? 'on' : ''}`} onClick={() => editor.updateBlock(block, { props: { color: c } })} />)}
        </div>
        <EmojiPicker onPick={(e) => { editor.updateBlock(block, { props: { emoji: e || '✦' } }); pop.close(); }} />
      </Popover>
    </div>
  );
}
const Callout = createReactBlockSpec(
  { type: 'callout', propSchema: { emoji: { default: '✦' }, color: { default: 'red' } }, content: 'inline' },
  { render: (p) => <CalloutView {...p} /> },
);

function DbPicker({ onPick }) {
  const dbs = store.get().tree.filter((t) => t.kind === 'database');
  const [name, setName] = useState('');
  return (
    <div className="db-picker" contentEditable={false}>
      <div className="dbp-title">Вставить базу данных</div>
      <div className="dbp-list">
        {dbs.map((d) => <button key={d.id} onClick={() => onPick(d.id)}>{d.icon} {d.title}</button>)}
      </div>
      <div className="dbp-new">
        <input className="input" aria-label="Название новой базы" placeholder="…или новая база: название" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn small red" disabled={!name.trim()} onClick={async () => {
          const d = await api.create({ kind: 'database', title: name.trim(), icon: '🗂️', parent_id: store.get().route.page });
          onPick(d.id);
        }}>Создать</button>
      </div>
    </div>
  );
}
const DbView = createReactBlockSpec(
  { type: 'dbview', propSchema: { dbId: { default: '' }, viewId: { default: '' }, filterProp: { default: '' }, filterValue: { default: '' } }, content: 'none' },
  {
    render: ({ block, editor }) => (
      <div className="dbview-block" contentEditable={false}>
        {block.props.dbId
          ? <Database dbId={block.props.dbId} viewId={block.props.viewId} filterProp={block.props.filterProp} filterValue={block.props.filterValue} inline />
          : <DbPicker onPick={(id) => editor.updateBlock(block, { props: { dbId: id } })} />}
      </div>
    ),
  },
);

function EmbedView({ block, editor }) {
  const [v, setV] = useState('');
  const e = embedUrl(block.props.url);
  if (!block.props.url || !e) {
    return (
      <div className="embed-input" contentEditable={false}>
        <Ic n="out" />
        <input className="input" aria-label="Ссылка для встраивания" placeholder="Ссылка: YouTube, TikTok, Instagram, Telegram, Spotify, Figma, сайт…" value={v} onChange={(x) => setV(x.target.value)}
          onKeyDown={(x) => x.key === 'Enter' && v && editor.updateBlock(block, { props: { url: v.trim() } })} />
        <button className="btn small red" onClick={() => v && editor.updateBlock(block, { props: { url: v.trim() } })}>Встроить</button>
      </div>
    );
  }
  return (
    <div className={`embed ${e.ratio === '9/16' ? 'tall' : ''}`} contentEditable={false}>
      <iframe src={e.src} title="embed" style={{ aspectRatio: e.ratio || undefined, height: e.ratio ? undefined : e.h }} allow="autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write" allowFullScreen loading="lazy" />
      <div className="embed-cap"><a href={block.props.url} target="_blank" rel="noreferrer">{block.props.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)}</a>
        <button onClick={() => editor.updateBlock(block, { props: { url: '' } })}>Изменить</button></div>
    </div>
  );
}
const Embed = createReactBlockSpec(
  { type: 'embed', propSchema: { url: { default: '' } }, content: 'none' },
  { render: (p) => <EmbedView {...p} /> },
);

export const schema = BlockNoteSchema.create({
  blockSpecs: { ...defaultBlockSpecs, callout: Callout(), dbview: DbView(), embed: Embed() },
  styleSpecs: { ...defaultStyleSpecs, ...textStyles },
});

const theme = {
  colors: {
    editor: { text: 'var(--text)', background: 'transparent' },
    menu: { text: 'var(--text)', background: 'var(--raise)' },
    tooltip: { text: 'var(--text)', background: 'var(--raise-2)' },
    hovered: { text: 'var(--text)', background: 'var(--hover)' },
    selected: { text: 'var(--on-red)', background: 'var(--red)' },
    disabled: { text: 'var(--faint)', background: 'var(--raise)' },
    shadow: 'rgba(0,0,0,.45)',
    border: 'var(--line)',
    sideMenu: 'var(--faint)',
  },
  borderRadius: 10,
  fontFamily: 'var(--font-sans)',
};

// ---------- anything already written → a database ----------
const LISTS = ['bulletListItem', 'numberedListItem', 'checkListItem', 'toggleListItem'];
/** The block under the handle, together with the list it belongs to or the current selection. */
function around(editor, block) {
  const picked = editor.getSelection()?.blocks; if (picked?.length > 1 && picked.some((b) => b.id === block.id)) return picked;
  if (!LISTS.includes(block.type)) return [block];
  const row = editor.getParentBlock(block)?.children || editor.document, at = row.findIndex((b) => b.id === block.id); let a = at, z = at;
  while (a > 0 && LISTS.includes(row[a - 1].type)) a--; while (z < row.length - 1 && LISTS.includes(row[z + 1].type)) z++;
  return row.slice(a, z + 1);
}
async function toBase(editor, blocks) {
  const p = plan(blocks); if (!p) { toast('Здесь пока нечего превращать'); return; }
  const parent = store.get().route.page, tree = store.get().tree, title = tree.find((t) => t.id === parent)?.title;
  try {
    const id = await makeBase({ ...p, title: title ? `${title}: таблица` : 'Новая база', parent_id: tree.some((t) => t.id === parent) ? parent : null });
    editor.replaceBlocks(blocks, [{ type: 'dbview', props: { dbId: id } }]); refreshTree();
    toast(`Готово, записей: ${p.rows.length}. Вид меняет кнопка «Преобразить»`);
  } catch (e) { toast(e.message); }
}
function BaseItem() {
  const C = useComponentsContext(), editor = useBlockNoteEditor(), block = useExtensionState(SideMenuExtension, { editor, selector: (x) => x?.block });
  if (!block || !(block.type === 'table' || block.type === 'paragraph' || LISTS.includes(block.type))) return null;
  return <C.Generic.Menu.Item className="bn-menu-item" onClick={() => toBase(editor, around(editor, block))}>Превратить в базу</C.Generic.Menu.Item>;
}
const HandleMenu = () => <DragHandleMenu><BaseItem /><RemoveBlockItem>Удалить</RemoveBlockItem><BlockColorsItem>Цвета</BlockColorsItem><TableRowHeaderItem>Строка заголовков</TableRowHeaderItem><TableColumnHeaderItem>Столбец заголовков</TableColumnHeaderItem></DragHandleMenu>;
const LiveHandleMenu = () => <DragHandleMenu><RemoveBlockItem>Удалить</RemoveBlockItem><BlockColorsItem>Цвета</BlockColorsItem></DragHandleMenu>;

function customItems(editor, live) {
  const group = 'GOMINI';
  const items = [
    { title: 'Выноска', subtext: 'Блок-акцент с иконкой', aliases: ['callout', 'vynoska', 'акцент'], group, icon: <span className="slash-ic"><Ic n="callout" /></span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'callout' }) },
    { title: 'База данных', subtext: 'Таблица, доска, галерея или календарь', aliases: ['database', 'db', 'база', 'таблица'], group, own: true, icon: <span className="slash-ic">▤</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'dbview' }) },
    { title: 'Шаблон базы', subtext: 'Бюджет, привычки, план, путешествие', aliases: ['template', 'шаблон', 'диаграмма', 'chart'], group, icon: <span className="slash-ic"><Ic n="chart" /></span>, own: true,
      onItemClick: () => store.set({ modal: `templates:${store.get().route.page}` }) },
    { title: 'Встроить ссылку', subtext: 'YouTube, TikTok, Reels, Telegram, Spotify', aliases: ['embed', 'youtube', 'видео', 'tiktok'], group, icon: <span className="slash-ic"><Ic n="out" /></span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'embed' }) },
    { title: 'Подстраница', subtext: 'Новая страница внутри этой', aliases: ['page', 'страница'], group, own: true, icon: <span className="slash-ic">❏</span>,
      onItemClick: async () => {
        const parent = store.get().route.page;
        const p = await api.create({ parent_id: parent, title: 'Новая страница', icon: '📄' });
        const cur = editor.getTextCursorPosition().block;
        editor.insertBlocks([{ type: 'paragraph', content: [{ type: 'link', href: `#/p/${p.id}`, content: [{ type: 'text', text: '📄 Новая страница', styles: { bold: true } }] }] }], cur, 'after');
        go(p.id);
      } },
  ];
  return live ? items.filter((i) => !i.own) : items; // databases and subpages stay in one studio, a friend would see an empty frame
}

/** room is set when the page is edited together with other people (see live.js). */
export default function Editor({ page, extVersion, extOrigin, room, thread, locked }) {
  const lastSaved = useRef(JSON.stringify(page.content || []));
  const editor = useCreateBlockNote(room
    ? withCollaboration({ schema, dictionary: ru, resolveFileUrl: resolveFile, uploadFile: (file) => uploadShared(thread, file), collaboration: { fragment: room.fragment, user: room.user, provider: { awareness: room.aware }, showCursorLabels: 'activity' } })
    : { schema, dictionary: ru, initialContent: page.content?.length ? page.content : undefined, resolveFileUrl: resolveFile, uploadFile: async (file) => (await api.upload(file)).url }, [page.id, room]);

  const save = useMemo(() => debounce(async (id, doc) => {
    try {
      const out = room ? await toLocal(doc) : doc, json = JSON.stringify(out);
      if (json === lastSaved.current) return;
      lastSaved.current = json;
      await api.update(id, { content: out });
    } catch (e) { console.error(e); }
  }, room ? 900 : 450), [room]);

  useEffect(() => () => save.flush(), [save]);

  // content changed elsewhere (Claude, another window): swap it in. In a shared page the room is the truth, so a copy from the phone is ignored.
  useEffect(() => {
    if (!extVersion || (room && extOrigin?.current !== 'claude')) return;
    const json = JSON.stringify(page.content || []);
    if (json === lastSaved.current) return;
    lastSaved.current = json;
    const put = (blocks) => { try { editor.replaceBlocks(editor.document, blocks?.length ? blocks : [{ type: 'paragraph' }]); } catch (e) { console.error(e); } };
    if (room) toShared(thread, page.content).then(put).catch((e) => toast(e.message)); else put(page.content);
  }, [extVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // internal page links
  const onClick = (e) => {
    const a = e.target.closest('a[href^="#/p/"]');
    if (a) { e.preventDefault(); location.hash = a.getAttribute('href'); }
  };

  return (
    <div className="editor" onClickCapture={onClick}>
      <BlockNoteView editor={editor} theme={theme} editable={!locked} slashMenu={false} formattingToolbar={false} sideMenu={false} onChange={() => save(page.id, editor.document)}>
        <SuggestionMenuController triggerCharacter="/" getItems={async (q) => filterSuggestionItems([...customItems(editor, !!room), ...getDefaultReactSlashMenuItems(editor)], q)} />
        <FormattingToolbarController formattingToolbar={TextToolbar} />
        {!locked && <SideMenuController sideMenu={(p) => <SideMenu {...p} dragHandleMenu={room ? LiveHandleMenu : HandleMenu} />} />}
      </BlockNoteView>
    </div>
  );
}
