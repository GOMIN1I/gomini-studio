/* The rail picks a space, the panel shows only what matters in it. No endless tree: pages are walked level by level,
   and «Сейчас» is the day itself: what is on, what is next, what is due, what is usually open at this moment. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, go, isMobile, openPeek, refreshTree, store, toast, useDb, useStore } from '../api.js';
import { preview, unreadCount, useHub } from '../hub.js';
import { instant, nowWall, toWall, wallT12, wallYmd } from '../tz.js';
import { tidy, todayStr } from '../util.js';
import { setPanel, usePanels } from '../panels.js';
import { SyncButton } from './DeviceSync.jsx';
import { Wordmark } from './Wordmark.jsx';
import { Ic } from './icons.jsx';
import { MenuItem, Popover, usePop } from './ui.jsx';

const Icon = ({ k }) => <Ic n={k} s={22} />;
const SPACES = [['now', 'Сейчас'], ['pages', 'Страницы'], ['bases', 'Базы'], ['people', 'Люди']];

// ---------- what is opened often and lately ----------
const USE = 'gomini:use', WEEK = 7 * 864e5;
const readUse = () => { try { return JSON.parse(localStorage.getItem(USE) || '{}'); } catch { return {}; } };
const heat = (u, now = Date.now()) => u.n * 0.5 ** ((now - u.at) / WEEK);
export function noteVisit(id) { if (!id || id === 'people' || id === 'home') return; const all = readUse(), now = Date.now(); all[id] = { n: (all[id] ? heat(all[id], now) : 0) + 1, at: now }; const top = Object.entries(all).sort((a, b) => heat(b[1], now) - heat(a[1], now)).slice(0, 60); try { localStorage.setItem(USE, JSON.stringify(Object.fromEntries(top))); } catch { /* storage unavailable */ } }

const spaceOf = (route, tree) => { if (route.page === 'people') return 'people'; const p = tree.find((t) => t.id === route.page); return !p || p.special ? 'now' : p.kind === 'database' ? 'bases' : 'pages'; };

export function Sidebar() {
  const { tree, route } = useStore((s) => s), unread = unreadCount(useHub()), space = useStore((s) => s.space) || spaceOf(route, tree);
  useEffect(() => { noteVisit(route.page); if (!isMobile()) store.set({ space: null }); }, [route.page]);
  const pan = usePanels(), phone = isMobile();
  const pick = (s) => { store.set({ space: s, sidebar: true }); if (!phone && !pan.deck) setPanel('deck', { off: false }); };
  return (
    <aside className="sidebar" aria-label="Навигация">
      <nav className="rail" aria-label="Разделы" inert={!pan.rail}>
        <button className="rail-new" aria-label="Записать" title="Записать, ⌘J" onClick={() => store.set({ capture: true })}><Icon k="plus" /><span>Записать</span></button>
        {SPACES.map(([k, t]) => (
          <button key={k} className={`rail-b ${space === k ? 'on' : ''}`} aria-pressed={space === k} aria-label={t} title={pan.rail < 71 ? t : undefined} onClick={() => pick(k)}>
            {space === k && <motion.i layoutId="rail-ink" transition={{ type: 'spring', stiffness: 520, damping: 42 }} />}
            <Icon k={k} /><span>{t}</span>{k === 'people' && unread > 0 && <b aria-label={`Новых: ${unread}`}>{unread > 99 ? '99+' : unread}</b>}
          </button>))}
        <span className="rail-gap" />
        <button className="rail-b" aria-label="Корзина" title={pan.rail < 71 ? 'Корзина' : undefined} onClick={() => store.set({ modal: 'trash' })}><Icon k="bin" /><span>Корзина</span></button>
        <button className="rail-b" aria-label="Настройки" title={pan.rail < 71 ? 'Настройки' : undefined} onClick={() => store.set({ modal: 'settings' })}><Icon k="gear" /><span>Настройки</span></button>
      </nav>
      <div className="deck" inert={!phone && !pan.deck}>
        <button className="brand" aria-label="На главную" onClick={() => go('home')}><Wordmark /></button>
        <button className="side-search" onClick={() => store.set({ palette: true })}><span>Найти или сделать</span><kbd>⌘K</kbd></button>
        {!phone && !pan.rail && <nav className="deck-tabs" aria-label="Разделы">{SPACES.map(([k, t]) => <button key={k} className={space === k ? 'on' : ''} aria-pressed={space === k} aria-label={t} title={t} onClick={() => pick(k)}><Icon k={k} />{k === 'people' && unread > 0 && <b />}</button>)}<button aria-label="Записать" title="Записать, ⌘J" onClick={() => store.set({ capture: true })}><Icon k="plus" /></button><button aria-label="Настройки" title="Настройки" onClick={() => store.set({ modal: 'settings' })}><Icon k="gear" /></button></nav>}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={space} className="deck-in" initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}>
            {space === 'now' ? <Now tree={tree} route={route} /> : space === 'pages' ? <Pages tree={tree} route={route} /> : space === 'bases' ? <Bases tree={tree} route={route} /> : <Talks />}
          </motion.div>
        </AnimatePresence>
        <div className="deck-foot"><SyncButton /></div>
      </div>
    </aside>
  );
}
const Line = ({ p, on, note, children }) => <div className={`dk-line ${on ? 'on' : ''}`}><button className="dk-main" aria-current={on ? 'page' : undefined} onClick={() => go(p.id)}><i>{p.icon || '📄'}</i><span title={p.title}>{p.title || 'Без названия'}</span>{note && <em>{note}</em>}</button>{children}</div>;

// ---------- Сейчас ----------
function Now({ tree, route }) {
  const { db: ev } = useDb('events'), { db: td } = useDb('tasks'), [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 30000); return () => clearInterval(t); }, []);
  const today = todayStr(), w = nowWall(), now = w.getUTCHours() * 60 + w.getUTCMinutes();
  const day = useMemo(() => ((ev && ev.rows) || []).filter((r) => String(r.props.start || '').length > 10 && !r.props.allday && !r.props.done).map((r) => {
    const a = toWall(instant(r.props.start)), b = r.props.end ? toWall(instant(r.props.end)) : new Date(a.getTime() + 36e5); return { r, a, day: wallYmd(a), from: a.getUTCHours() * 60 + a.getUTCMinutes(), len: Math.max(15, (b - a) / 6e4) };
  }).filter((x) => x.day === today).sort((x, y) => x.a - y.a), [ev, today]);
  const cur = day.find((x) => x.from <= now && x.from + x.len > now), next = day.find((x) => x.from > now), left = next && next.from - now;
  const due = ((td && td.rows) || []).filter((r) => !r.props.done && r.props.date && r.props.date.slice(0, 10) <= today).sort((a, b) => a.props.date.localeCompare(b.props.date));
  const done = async (r) => { await api.update(r.id, { props: { done: true } }); toast('Сделано'); };
  const use = readUse(), often = Object.entries(use).sort((a, b) => heat(b[1]) - heat(a[1])).map(([id]) => tree.find((t) => t.id === id && !t.special)).filter(Boolean).slice(0, 6);
  const seen = new Set(often.map((p) => p.id)), hubs = tree.filter((t) => t.hub && !t.special && !seen.has(t.id)), specials = ['home', 'calendar', 'studio', 'money'].map((s) => tree.find((t) => t.special === s)).filter(Boolean);
  const x = (m) => `${(Math.min(1440, Math.max(0, m)) / 1440) * 100}%`;
  return (
    <>
      <button className="day" onClick={() => go('calendar')} aria-label="Открыть календарь">
        <b>{tidy(cur ? cur.r.title || 'Событие' : next ? next.r.title || 'Событие' : 'День свободен')}</b>
        <span>{cur ? `идёт до ${wallT12(new Date(cur.a.getTime() + cur.len * 6e4))}` : next ? (left < 60 ? `через ${left} мин` : `в ${wallT12(next.a)}`) : 'событий больше нет'}</span>
        <i className="day-line" aria-hidden="true">{day.map((e) => <i key={e.r.id} className={e.from + e.len <= now ? 'past' : ''} style={{ left: x(e.from), width: `max(4px, ${(Math.min(e.len, 1440 - e.from) / 1440) * 100}%)` }} />)}<u style={{ left: x(now) }} /></i>
        <small aria-hidden="true"><s>0</s><s>6</s><s>12</s><s>18</s><s>24</s></small>
      </button>
      <nav className="chips4" aria-label="Главное">{specials.map((p) => <button key={p.id} className={route.page === p.id ? 'on' : ''} onClick={() => go(p.id)}><i>{p.icon}</i><span>{p.special === 'home' ? 'Главная' : p.title}</span></button>)}</nav>
      {due.length > 0 && <section><h3>На сегодня <em>{due.length}</em></h3>{due.slice(0, 5).map((r) => <div key={r.id} className="dk-task"><button className="dk-check" aria-label={`Сделано: ${r.title}`} onClick={() => done(r)} /><button title={r.title} onClick={() => openPeek(r.id)}><span>{tidy(r.title) || 'Без названия'}</span>{r.props.date.slice(0, 10) < today && <em>просрочено</em>}</button></div>)}{due.length > 5 && <button className="dk-more" onClick={() => go('tasks')}>{`Ещё ${due.length - 5}`}</button>}</section>}
      {often.length > 0 && <section><h3>Под рукой</h3>{often.map((p) => <Line key={p.id} p={p} on={route.page === p.id} />)}</section>}
      {hubs.length > 0 && <section><h3>Закреплено</h3>{hubs.slice(0, 8).map((p) => <Line key={p.id} p={p} on={route.page === p.id} />)}</section>}
    </>
  );
}

// ---------- Страницы: one level at a time ----------
function Pages({ tree, route }) {
  const cur = tree.find((t) => t.id === route.page), kidsOf = (id) => tree.filter((t) => (t.parent_id || null) === id && !t.special && t.id !== 'system'), [q, setQ] = useState(''), [at, setAt] = useState(null), dir = useRef(1);
  useEffect(() => { if (!cur || cur.special) return; setAt(kidsOf(cur.id).length ? cur.id : cur.parent_id || null); }, [route.page, !!cur]); // eslint-disable-line react-hooks/exhaustive-deps
  const here = tree.find((t) => t.id === at), step = (id, d) => { dir.current = d; setAt(id); };
  const found = q.trim() ? tree.filter((t) => !t.special && (t.title || '').toLowerCase().includes(q.trim().toLowerCase())).slice(0, 40) : null, list = found || kidsOf(here ? here.id : null);
  const add = async () => { const p = await api.create({ parent_id: here?.id || null, title: '', icon: '📄' }); await refreshTree(); go(p.id); };
  const path = []; for (let p = here; p && path.length < 8; p = tree.find((t) => t.id === p.parent_id)) path.unshift(p);
  return (
    <>
      <input className="input dk-filter" placeholder="Найти по названию" aria-label="Найти страницу по названию" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setQ(''); if (e.key === 'Enter' && found?.[0]) { go(found[0].id); setQ(''); } }} />
      {!found && here && <div className="dk-path"><button aria-label="На уровень выше" onClick={() => step(here.parent_id || null, -1)}><Ic n="left" /></button><button className="dk-here" onClick={() => go(here.id)}>{here.icon} {here.title || 'Без названия'}</button>{path.length > 1 && <em>{path.length}</em>}</div>}
      <motion.div key={found ? 'q' : at || 'top'} initial={{ opacity: 0, x: 16 * dir.current }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}>
        {list.map((p) => { const n = kidsOf(p.id).length; return <Line key={p.id} p={p} on={route.page === p.id} note={found && tree.find((t) => t.id === p.parent_id)?.title}><PageDots p={p} route={route} />{n > 0 && !found && <button className="dk-in" aria-label={`Внутри «${p.title}»: ${n}`} onClick={() => step(p.id, 1)}>{n}<Ic n="right" s={14} /></button>}</Line>; })}
        {!list.length && <p className="dk-none">{found ? 'Ничего не нашлось' : 'Здесь пока пусто'}</p>}
      </motion.div>
      {!found && <button className="dk-add" onClick={add}><Ic n="plus" s={16} />{here ? 'Страница сюда' : 'Страница'}</button>}
    </>
  );
}
function PageDots({ p, route }) {
  const menu = usePop();
  return (
    <><button className="dk-dots" aria-label={`Действия: ${p.title}`} onClick={menu.toggle}><Ic n="more" /></button>
      <Popover anchor={menu.anchor} open={menu.open} onClose={menu.close} width={230}>
        <MenuItem icon={p.hub ? 'starOn' : 'star'} onClick={async () => { await api.update(p.id, { hub: !p.hub }); refreshTree(); menu.close(); }}>{p.hub ? 'Открепить' : 'Закрепить'}</MenuItem>
        {p.kind !== 'database' && <MenuItem icon="plus" onClick={async () => { menu.close(); const c = await api.create({ parent_id: p.id, title: '', icon: '📄' }); await refreshTree(); go(c.id); }}>Страница внутри</MenuItem>}
        <MenuItem icon="bin" danger onClick={async () => { await api.trash(p.id); refreshTree(); menu.close(); toast('В корзине'); if (route.page === p.id) go('home'); }}>В корзину</MenuItem>
      </Popover></>
  );
}

// ---------- Базы ----------
function Bases({ tree, route }) {
  const [q, setQ] = useState(''), list = tree.filter((t) => t.kind === 'database' && (t.title || '').toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <input className="input dk-filter" placeholder="Найти базу" aria-label="Найти базу" value={q} onChange={(e) => setQ(e.target.value)} />
      <button className="dk-tpl" onClick={() => store.set({ modal: 'templates' })}><svg viewBox="0 0 60 30" aria-hidden="true"><rect x="2" y="16" width="7" height="12" rx="2" /><rect x="13" y="9" width="7" height="19" rx="2" /><rect x="24" y="3" width="7" height="25" rx="2" /><circle cx="47" cy="15" r="9" fill="none" stroke="currentColor" strokeWidth="5" strokeDasharray="38 60" /></svg><span><b>Новая из шаблона</b>Бюджет, привычки, план</span></button>
      {list.map((p) => <Line key={p.id} p={p} on={route.page === p.id}><PageDots p={p} route={route} /></Line>)}
      {!list.length && <p className="dk-none">Ничего не нашлось</p>}
    </>
  );
}

// ---------- Люди ----------
function Talks() {
  const s = useHub(), open = (id) => { if (isMobile()) store.set({ sidebar: false }); location.hash = id ? `#/people/${id}` : '#/people'; };
  if (s.status !== 'in') return <div className="dk-empty"><p>Чаты, общие страницы и поиск общего времени с друзьями.</p><button className="btn red small" onClick={() => open()}>Войти или создать аккаунт</button></div>;
  return (
    <>
      {s.incoming.map((p) => <button key={p.id} className="dk-talk new" onClick={() => open()}><b>{p.name}</b><span>Хочет дружить</span></button>)}
      {s.threads.map((t) => <button key={t.id} className={`dk-talk ${t.unread ? 'new' : ''}`} onClick={() => open(t.id)}><b>{t.name}{t.peer && s.friends.find((f) => f.id === t.peer.id)?.online && <i aria-label="в сети" />}</b><span>{preview(t.last) || 'Пока пусто'}</span>{t.unread > 0 && <em className="side-badge">{t.unread}</em>}</button>)}
      <button className="dk-add" onClick={() => open()}>Все люди и чаты</button>
    </>
  );
}

/** Phone: the same spaces under the thumb. */
export function Dock() {
  const { tree, route, sidebar } = useStore((s) => s), unread = unreadCount(useHub()), space = useStore((s) => s.space) || spaceOf(route, tree);
  const B = ([k, t]) => <button key={k} className={space === k ? 'on' : ''} aria-label={t} onClick={() => { if (k === 'people') { store.set({ space: null, sidebar: false }); location.hash = '#/people'; } else if (sidebar && space === k) store.set({ sidebar: false, space: null }); else store.set({ space: k, sidebar: true }); }}><Icon k={k} /><span>{t}</span>{k === 'people' && unread > 0 && <b>{unread > 99 ? '99+' : unread}</b>}</button>;
  return <nav className="dock" aria-label="Разделы">{SPACES.slice(0, 2).map(B)}<button className="dock-new" aria-label="Записать" onClick={() => store.set({ capture: true, sidebar: false })}><Icon k="plus" /></button>{SPACES.slice(2).map(B)}</nav>;
}
