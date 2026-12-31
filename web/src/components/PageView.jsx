import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { api, usePage, go, store, useStore, toast, debounce, refreshTree } from '../api.js';
import { CoverArt, Popover, usePop, EmojiPicker, UploadButton, MenuItem } from './ui.jsx';
import { Database } from './db/Database.jsx';
import { PropEditor } from './db/PropValue.jsx';
import { typeIcon } from './db/logic.js';
import { exportPage } from '../exporter.js';
import { GRADIENTS, fmtDate } from '../util.js';
import Home from '../dashboards/Home.jsx';
import Studio from '../dashboards/Studio.jsx';
import Money from '../dashboards/Money.jsx';
import Calendar from '../dashboards/Calendar.jsx';
import { Ic } from './icons.jsx';
import { setBar, setShell } from '../look.js';
import PageStyle from './PageStyle.jsx';
import { hex, lookCss, lookSize, lookWidth, readLook, veilOf } from '../pagestyle.js';

const Editor = lazy(() => import('./Editor.jsx')), LivePage = lazy(() => import('./LivePage.jsx'));
const SPECIAL = { home: Home, studio: Studio, money: Money };

export default function PageView({ id, peek = false }) {
  const { page, setPage, error, extVersion, extOrigin } = usePage(id);
  if (error) return <div className="page-missing"><h2>Страница не найдена</h2><p className="muted">Возможно, она в корзине.</p><button className="btn" onClick={() => go('home')}>На главную</button></div>;
  if (!page) return <div className="page-loading"><span /></div>;
  return <PageInner key={page.id} page={page} setPage={setPage} extVersion={extVersion} extOrigin={extOrigin} peek={peek} />;
}

function PageInner({ page, setPage, extVersion, extOrigin, peek }) {
  const themeLight = useStore((s) => s.look.light), fonts = useStore((s) => s.settings.fonts), [styling, setStyling] = useState(false);
  const look = readLook(page), css = useMemo(() => lookCss(look, themeLight), [JSON.stringify(look), themeLight, fonts]); // eslint-disable-line react-hooks/exhaustive-deps
  const paper = hex(look.paper), veil = veilOf(look);
  const wallpaper = page.kind === 'row' ? null : page.props?.wallpaper || null;
  useEffect(() => { if (!peek) store.set({ wallpaper, paper, veil }); }, [wallpaper, paper, veil, peek]);
  useEffect(() => () => { if (!peek) store.set({ wallpaper: null, paper: null, veil: null }); }, [peek]);
  // the paper and the accent of the open page reach the panels, the menus and the status bar: one window, one colour world
  useEffect(() => { if (peek) return undefined; const st = document.documentElement.style, keys = Object.entries(css.shell || {}); keys.forEach(([k, v]) => st.setProperty(k, v)); setShell(css.tone); return () => { keys.forEach(([k]) => st.removeProperty(k)); setShell(null); }; }, [css, peek]);
  if (page.special === 'calendar' && !peek) return <motion.div className="page-cal" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }}><Calendar /></motion.div>;
  const Special = SPECIAL[page.special];
  const wide = page.kind === 'database' || !!Special;
  const patch = async (p) => { setPage((x) => ({ ...x, ...p, props: { ...x.props, ...p.props } })); await api.update(page.id, p); if ('title' in p || 'icon' in p || 'cover' in p || 'hub' in p) refreshTree(); };

  return (
    <motion.article className={`page ${LIGHT_COVERS.includes(page.cover) ? 'cover-light' : ''} ${wide ? 'wide' : ''} ${peek ? 'in-peek' : ''} ${page.cover ? 'has-cover' : ''} ${css.tone ? `tone-${css.tone}` : ''} ${Object.keys(look).length ? 'styled' : ''}`}
      style={{ ...css.vars, ...(lookSize(look) ? { '--z': lookSize(look) } : {}), ...(lookWidth(look) ? { '--pw': `${lookWidth(look)}px` } : {}), ...(peek && paper ? { background: paper } : {}) }}
      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}>
      {!peek && <TopBar page={page} patch={patch} onStyle={() => setStyling(!styling)} />}
      <Cover page={page} patch={patch} />
      <div className="page-body">
        <PageHead page={page} patch={patch} onStyle={peek ? null : () => setStyling(true)} />
        {page.kind === 'row' && <PropsPanel page={page} setPage={setPage} />}
        {Special && <Special />}
        {page.kind === 'database' ? (
          <Database dbId={page.id} />
        ) : (
          <Suspense fallback={<div className="editor-loading" />}>
            {page.props?._live?.room ? <LivePage {...{ page, setPage, extVersion, extOrigin }} /> : <Editor page={page} extVersion={extVersion} extOrigin={extOrigin} />}
          </Suspense>
        )}
      </div>
      {!peek && page.kind !== 'row' && createPortal(<PageStyle page={page} patch={patch} open={styling} onClose={() => setStyling(false)} />, document.body)}
    </motion.article>
  );
}

const LIGHT_COVERS = ['grad:paper', 'grad:gori', 'grad:media'];
function TopBar({ page, patch, onStyle }) {
  const tree = useStore((s) => s.tree);
  const menu = usePop(), bar = useRef();
  // clear over the cover, one solid sheet with the status bar once text runs under it; on the phone it steps aside while reading down
  useEffect(() => {
    const el = bar.current, box = el?.closest('.main');
    if (!box) return undefined;
    let last = box.scrollTop;
    const see = () => {
      const y = box.scrollTop, h = el.offsetHeight, art = el.parentElement.querySelector('.page-cover'), title = el.parentElement.querySelector('.page-title');
      const over = !!art && art.getBoundingClientRect().bottom > h;
      el.classList.toggle('over', over); el.classList.toggle('solid', !over && y > 4);
      el.classList.toggle('named', !!title && title.getBoundingClientRect().bottom < h);
      if (Math.abs(y - last) > 6) { el.classList.toggle('away', y > last && y > h * 2); last = y; }
      setBar(over ? LIGHT_COVERS.includes(page.cover) : null);
    };
    see(); box.addEventListener('scroll', see, { passive: true });
    return () => { box.removeEventListener('scroll', see); setBar(null); };
  }, [page.cover]);
  const crumbs = useMemo(() => {
    const out = [];
    let cur = page.kind === 'row' ? tree.find((t) => t.id === page.db_id) : tree.find((t) => t.id === page.parent_id);
    while (cur && out.length < 6) { out.unshift(cur); cur = tree.find((t) => t.id === cur.parent_id); }
    return out;
  }, [tree, page]);
  return (
    <div className="topbar" ref={bar}>
      <div className="crumbs">
        {crumbs.map((c) => <button key={c.id} onClick={() => go(c.id)}>{c.icon} {c.title}</button>)}
        <span className="crumb-cur">{page.icon} {page.title || 'Без названия'}</span>
      </div>
      <div className="topbar-r">
        <span className="edited">{`изм. ${fmtDate(page.updated_at).replace(/^\p{L}(?=[\p{L}’]*,)/u, (c) => c.toLowerCase())}`}</span>
        {page.kind !== 'row' && page.special !== 'calendar' && <button className="btn ghost small tb-style" aria-label="Оформление страницы" onClick={onStyle}><Ic n="drop" /><span>Оформление</span></button>}
        <button className="icon-btn" aria-label="Действия со страницей" onClick={menu.toggle}><Ic n="more" s={20} /></button>
        <PageMenu page={page} patch={patch} pop={menu} />
      </div>
    </div>
  );
}

const FORMATS = [['gomini', 'Для GOMINI STUDIO', '.gomini'], ['docx', 'Word', '.docx'], ['xlsx', 'Excel', '.xlsx'], ['pptx', 'PowerPoint', '.pptx'], ['ics', 'Календарь', '.ics'], ['md', 'Markdown', '.md'], ['html', 'Веб-страница', '.html'], ['pdf', 'PDF или печать', '.pdf'], ['csv', 'Таблица', '.csv'], ['json', 'Данные', '.json']];
export function PageMenu({ page, patch, pop }) {
  const [sub, setSub] = useState(false);
  useEffect(() => { if (!pop.open) setSub(false); }, [pop.open]);
  const save = async (kind) => {
    pop.close();
    if (kind === 'pdf') {
      const native = window.webkit?.messageHandlers?.gominiNative;
      return setTimeout(() => (native ? native.postMessage({ type: 'print' }) : window.print()), 250);
    }
    try { const lost = await exportPage(page.id, kind); if (lost) toast(`Не поместилось файлов: ${lost}`); } catch (e) { toast(e.message); }
    return undefined;
  };
  if (sub) return (
    <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={270} align="end">
      <MenuItem icon="left" onClick={() => setSub(false)}>Экспорт</MenuItem>
      <div className="menu-sep" />
      {FORMATS.filter(([k]) => (page.kind === 'database' ? !['md', 'html', 'docx', 'pptx'].includes(k) && (k !== 'ics' || page.schema?.some((p) => p.type === 'date')) : !['csv', 'xlsx', 'ics'].includes(k))).map(([k, t, ext]) => <MenuItem key={k} hint={ext} onClick={() => save(k)}>{t}</MenuItem>)}
    </Popover>
  );
  return (
    <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={250} align="end">
      {page.kind !== 'row' && <MenuItem icon={page.hub ? 'starOn' : 'star'} onClick={() => { patch({ hub: !page.hub }); pop.close(); }}>{page.hub ? 'Убрать из Navigate' : 'Добавить в Navigate'}</MenuItem>}
      {!page.special && <MenuItem icon="send" onClick={() => { pop.close(); store.set({ modal: `share:${page.id}` }); }}>Отправить или править вместе</MenuItem>}
      <MenuItem icon="copy" onClick={async () => { const c = await api.duplicate(page.id); if (page.props?._live) await api.update(c.id, { props: { _live: null } }); pop.close(); refreshTree(); go(c.id); }}>Дублировать</MenuItem>
      <MenuItem icon="save" hint={<Ic n="right" s={14} />} onClick={() => setSub(true)}>Экспорт</MenuItem>
      <MenuItem icon="number" onClick={() => { navigator.clipboard.writeText(page.id); toast(`ID скопирован — можно сказать агенту «страница ${page.id}»`); pop.close(); }}>Скопировать ID для ИИ-агента</MenuItem>
      {!page.special && <MenuItem icon="bin" danger onClick={async () => { await api.trash(page.id); pop.close(); toast('Перемещено в корзину'); refreshTree(); store.set({ peek: null }); if (store.get().route.page === page.id) go('home'); }}>В корзину</MenuItem>}
    </Popover>
  );
}

function Cover({ page, patch }) {
  const pop = usePop();
  if (!page.cover) return <div className="cover-spacer" />;
  return (
    <div className="page-cover">
      <motion.div className="pc-inner" initial={{ scale: 1.06, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}>
        <CoverArt cover={page.cover} play />
      </motion.div>
      <div className="cover-actions">
        <button className="btn glass small" aria-label="Сменить обложку" onClick={pop.toggle}><Ic n="image" s={16} /><span>Сменить обложку</span></button>
        <button className="btn glass small ca-off" onClick={() => patch({ cover: null })}>Убрать</button>
      </div>
      <CoverPicker pop={pop} patch={patch} has />
    </div>
  );
}

function CoverPicker({ pop, patch, has }) {
  const [url, setUrl] = useState('');
  return (
    <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={400} align="end">
      <div className="menu-pad">
        <div className="menu-title mt-row">Обложки{has && <button className="btn ghost small" onClick={() => { patch({ cover: null }); pop.close(); }}>Убрать</button>}</div>
        <div className="grad-grid">{GRADIENTS.map((g) => <button key={g} onClick={() => { patch({ cover: g }); pop.close(); }}><CoverArt cover={g} /></button>)}</div>
        <div className="menu-title">Своя картинка или видео</div>
        <UploadButton className="btn small" onUploaded={(r) => { patch({ cover: r.url }); pop.close(); }}>Загрузить файл</UploadButton>
        <div className="filter-row">
          <input className="input" aria-label="Ссылка на картинку" placeholder="или ссылка на картинку" value={url} onChange={(e) => setUrl(e.target.value)} />
          <button className="btn small" onClick={() => { if (url) { patch({ cover: url }); pop.close(); } }}>OK</button>
        </div>
      </div>
    </Popover>
  );
}

function PageHead({ page, patch, onStyle }) {
  const iconPop = usePop();
  const coverPop = usePop();
  const titleRef = useRef();
  const saveTitle = useMemo(() => debounce((t) => patch({ title: t }), 400), [page.id]);
  useEffect(() => { if (titleRef.current && titleRef.current.textContent !== page.title) titleRef.current.textContent = page.title; }, [page.title]);
  useEffect(() => () => saveTitle.flush(), [saveTitle]);
  return (
    <div className={`page-head ${page.icon ? 'has-icon' : ''}`}>
      {page.icon && (
        <motion.button className="page-icon" onClick={iconPop.toggle} aria-label="Сменить иконку страницы" >{page.icon}</motion.button>
      )}
      <div className="head-actions">
        {!page.icon && <button onClick={iconPop.toggle}><Ic n="smile" s={16} />Иконка</button>}
        {!page.cover && <button onClick={coverPop.toggle}><Ic n="image" s={16} />Обложка</button>}
        {page.kind !== 'row' && onStyle && <button className="ha-style" onClick={onStyle}><Ic n="drop" s={16} />Оформление</button>}
      </div>
      <Popover anchor={iconPop.anchor} open={iconPop.open} onClose={iconPop.close} width={320}>
        <EmojiPicker onPick={(e) => { patch({ icon: e }); iconPop.close(); }} />
      </Popover>
      <CoverPicker pop={coverPop} patch={patch} />
      <h1 ref={titleRef} className="page-title" contentEditable suppressContentEditableWarning data-placeholder="Без названия"
        onInput={(e) => saveTitle(e.currentTarget.textContent)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); document.querySelector('.editor [contenteditable]')?.focus(); } }}>{page.title}</h1>
    </div>
  );
}

function PropsPanel({ page, setPage }) {
  const db = page.database;
  const [schema, setSchema] = useState(db.schema);
  const props = schema.filter((p) => p.type !== 'title');
  const change = async (pid, v) => {
    setPage((x) => ({ ...x, props: { ...x.props, [pid]: v } }));
    await api.update(page.id, { props: { [pid]: v } });
  };
  const onSchema = async (s) => { setSchema(s); await api.setDb(db.id, { schema: s }); };
  return (
    <div className="props-panel">
      <button className="pp-from" onClick={() => go(db.id)}>{db.icon} {db.title}</button>
      {props.map((p, i) => (
        <motion.div key={p.id} className="pp-row" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.05 + i * 0.02 }}>
          <span className="pp-name"><Ic n={typeIcon(p.type)} s={16} />{p.name}</span>
          <span className="pp-val"><PropEditor prop={p} value={page.props[p.id]} schema={schema} onSchema={onSchema} onChange={(v) => change(p.id, v)} className="wide" /></span>
        </motion.div>
      ))}
    </div>
  );
}
