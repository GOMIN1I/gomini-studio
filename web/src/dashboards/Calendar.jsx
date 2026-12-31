import { weekdays, months, dayMonth, cap, seedWord, DUE, FINISHED } from '../i18n.js';
import { Ic } from '../components/icons.jsx';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { api, store, useStore, onEvent, openPeek, toast, refreshTree, CLIENT } from '../api.js';
import { celebrate, shower, accentOf } from '../fx.js';
import { useNotify, setPrefs, requestPermission, sendTest, LEADS, leadText } from '../notify.js';
import { setPanel, usePanels } from '../panels.js';
import { Grip } from '../components/Grip.jsx';
import { instant, toWall, fromWall, nowWall, zoneLabel } from '../tz.js';

/* Calendar: a day / week / month planner.
   Everything is shown and entered on the studio clock (see tz.js).
   Inside this file every Date is a "wall" date: its UTC fields hold the studio clock, so use getUTC* / setUTC* only.
   Events live in the "События" database (id: events), so sync and MCP see them like any other row.
   Dates of other databases (deadlines, publications) are shown as optional layers and can be dragged too. */

// ---------- constants ----------
const HOUR_DEFAULT = 56;    // px per hour (rows), user-resizable
const HOUR_MIN = 32, HOUR_MAX = 180, COL_MIN = 84, COL_MAX = 640, ROW_MIN = 60, ROW_MAX = 320;
const SNAP = 15;            // minutes
const MIN_DUR = 26;         // visual minimum so short events stay readable and never stack on top of each other
const WD = weekdays('short');
const MONTHS = months();
const MONTHS_SHORT = months('short');
const WD_LONG = weekdays('long');

export const CALS = [
  { name: seedWord('Личное'), color: 'blue' }, { name: seedWord('Работа'), color: 'orange' }, { name: seedWord('Проекты'), color: 'red' },
  { name: seedWord('Семья'), color: 'purple' }, { name: seedWord('Спорт'), color: 'green' }, { name: seedWord('Учёба'), color: 'yellow' },
  { name: seedWord('Здоровье'), color: 'pink' }, { name: seedWord('Дела'), color: 'gray' },
];
const LAYER_COLORS = ['teal', 'pink', 'yellow', 'green', 'purple', 'orange', 'blue'];
const SCHEMA = [
  { id: 'title', name: 'Название', type: 'title' },
  { id: 'start', name: 'Начало', type: 'date' },
  { id: 'end', name: 'Конец', type: 'date' },
  { id: 'allday', name: 'Весь день', type: 'checkbox' },
  { id: 'cal', name: 'Календарь', type: 'select', options: CALS.map((c) => ({ id: c.name, name: c.name, color: c.color })) },
  { id: 'notes', name: 'Заметки', type: 'text' },
  { id: 'done', name: 'Выполнено', type: 'checkbox' },
  { id: 'remind', name: 'Напомнить (мин)', type: 'number', format: 'int' },
];
const CalCtx = createContext({ toggleDone: () => {}, pop: null });

// ---------- dates ----------
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const sod = (d) => { const x = new Date(d); x.setUTCHours(0, 0, 0, 0); return x; };
const addD = (d, n) => { const x = new Date(d); x.setUTCDate(x.getUTCDate() + n); return x; };
const mondayOf = (d) => addD(sod(d), -((d.getUTCDay() + 6) % 7));
const atMin = (day, m) => { const x = sod(day); x.setUTCMinutes(m); return x; };
const monthOf = (d, dm = 0, day = 1) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + dm, day)); // 1st of the month (dm months away); day 0 = last day of the month before
const hhmm = (d) => `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; // for <input> values only
const per = (d) => (d.getUTCHours() < 12 ? 'AM' : 'PM');
const t12 = (d, period = true) => { const h = d.getUTCHours() % 12 || 12; const m = d.getUTCMinutes(); return `${h}${m ? `:${pad(m)}` : ''}${period ? ` ${per(d)}` : ''}`; };
const t12full = (d) => `${d.getUTCHours() % 12 || 12}:${pad(d.getUTCMinutes())} ${per(d)}`;
const range12 = (a, b) => (per(a) === per(b) ? `${t12(a, false)}–${t12(b)}` : `${t12(a)} – ${t12(b)}`);
const hourLabel = (h) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
function parseTime(txt) {
  const m = String(txt).trim().toLowerCase().match(/^(\d{1,2})(?:[:.\s]?(\d{2}))?\s*([ap])?\.?\s*m?\.?$/);
  if (!m) return null;
  let h = Number(m[1]); const min = Number(m[2] || 0);
  if (min > 59 || h > 24) return null;
  if (m[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (m[3] === 'p' ? 12 : 0); } else if (h === 24) h = 0;
  return [h, min];
}
const fromYmd = (s) => new Date(`${s}T00:00:00Z`);
const parse = (v) => (!v || typeof v !== 'string' ? null : v.length > 10 ? { d: toWall(instant(v)), allDay: false } : { d: fromYmd(v), allDay: true });
const fmt = (d, allDay) => (allDay ? ymd(d) : fromWall(d).toISOString());
const roundUp = (d, step = 30) => { const x = new Date(d); x.setUTCSeconds(0, 0); const m = x.getUTCMinutes(); x.setUTCMinutes(m + ((step - (m % step)) % step || step)); return x; };

// ---------- icons (one stroke, one weight) ----------
const Ico = ({ n, s = 18 }) => <Ic n={{ trash: 'bin', open: 'expand' }[n] || n} s={s} />;

// ---------- the "done" button: ring fills, the tick draws itself, confetti flies, the title gets struck through ----------
const DoneGlyph = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5" /><path d="M7.4 12.6l3.1 3.1 6.2-6.7" pathLength="1" /></svg>
);
function DoneBtn({ it, size = 18 }) {
  const { toggleDone, pop } = useContext(CalCtx);
  if (!it.canDone) return null;
  const fire = (e) => { e.stopPropagation(); e.preventDefault(); toggleDone(it, e.currentTarget); };
  return (
    <span role="checkbox" aria-checked={!!it.done} tabIndex={0} title={it.done ? 'Вернуть в невыполненные' : 'Выполнено'}
      aria-label={it.done ? `${it.title}: выполнено, вернуть` : `Отметить «${it.title}» выполненным`}
      className={`nc-done ${it.done ? 'on' : ''} ${pop === it.key ? 'popping' : ''}`} style={{ '--sz': `${size}px` }}
      onPointerDown={(e) => e.stopPropagation()} onClick={fire}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); toggleDone(it, e.currentTarget); } }}>
      <DoneGlyph />
    </span>
  );
}

// ---------- small hooks ----------
function useMobile() {
  const [m, setM] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  useEffect(() => {
    const q = window.matchMedia('(max-width: 760px)');
    const f = () => setM(q.matches);
    q.addEventListener('change', f);
    return () => q.removeEventListener('change', f);
  }, []);
  return m;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// Excel-style border dragging: calls onMove(dx, dy) until the pointer is released
function dragBorder(e, cursor, onMove) {
  if (e.pointerType === 'touch' || e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  const x0 = e.clientX, y0 = e.clientY;
  document.body.style.cursor = cursor;
  document.body.style.userSelect = 'none';
  const mv = (ev) => onMove(ev.clientX - x0, ev.clientY - y0, ev);
  const up = () => {
    document.body.style.cursor = ''; document.body.style.userSelect = '';
    window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
  };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}

function useWidth(ref) {
  const [w, setW] = useState(1200);
  useLayoutEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}
function usePersist(key, init) {
  const k = `gomini.cal.${key}`;
  const [v, setV] = useState(() => { try { const s = localStorage.getItem(k); return s == null ? init : JSON.parse(s); } catch { return init; } });
  useEffect(() => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } }, [k, v]);
  return [v, setV];
}
function useNow() {
  const [now, setNow] = useState(() => nowWall());
  useEffect(() => { const t = setInterval(() => setNow(nowWall()), 30000); return () => clearInterval(t); }, []);
  return now;
}

// ---------- data ----------
let ensuring = null;
let upgraded = false;
export function ensureEvents() {
  if (store.get().tree.some((t) => t.id === 'events')) {
    // databases created by an older version miss the "done" / "remind" columns
    if (!upgraded) {
      upgraded = true;
      api.db('events').then((d) => {
        const miss = SCHEMA.filter((p) => !d.schema?.some((x) => x.id === p.id));
        if (miss.length) api.setDb('events', { schema: [...d.schema, ...miss] }).catch(() => {});
      }).catch(() => {});
    }
    return Promise.resolve();
  }
  if (!ensuring) {
    ensuring = api.create({
      id: 'events', kind: 'database', title: 'События', icon: '🗓️', parent_id: 'system', schema: SCHEMA,
      views: [{ id: 'table', name: 'Таблица', type: 'table' }, { id: 'cal', name: 'Календарь', type: 'calendar', dateProp: 'start' }],
    }).catch(() => {}).then(() => refreshTree()).finally(() => { ensuring = null; });
  }
  return ensuring;
}

function useCalData() {
  const tree = useStore((s) => s.tree);
  const ids = useMemo(() => tree.filter((t) => t.kind === 'database').map((t) => t.id).join(','), [tree]);
  const [dbs, setDbs] = useState({});
  const [ready, setReady] = useState(false);
  const layerIds = useRef(null);
  const dbsRef = useRef({});
  dbsRef.current = dbs;
  const load = useCallback(async (only) => {
    const all = ids ? ids.split(',') : [];
    let want = layerIds.current ? all.filter((id) => id === 'events' || layerIds.current.has(id)) : all;
    if (only) want = want.filter((id) => only.has(id));
    if (!want.length) { setReady(true); return; }
    const res = await Promise.all(want.map((id) => api.db(id).then((d) => [id, d]).catch(() => null)));
    const got = res.filter(Boolean);
    if (!layerIds.current) layerIds.current = new Set(got.filter(([, d]) => d.schema?.some((p) => p.type === 'date')).map(([id]) => id));
    setDbs((prev) => ({ ...prev, ...Object.fromEntries(got) }));
    setReady(true);
  }, [ids]);
  useEffect(() => { layerIds.current = null; load(); }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sync pings ("device", "settings") fire every cycle and our own edits are already applied locally:
  // reload only the databases that really changed instead of all of them.
  useEffect(() => {
    let t;
    let pending = new Set();
    const off = onEvent((ev) => {
      if (ev.origin === CLIENT) return;
      const changed = (ev.ids || []).filter((i) => i !== 'device' && i !== 'settings');
      if (!changed.length) return;
      changed.forEach((i) => pending.add(i));
      clearTimeout(t);
      t = setTimeout(() => {
        const known = dbsRef.current;
        const only = new Set();
        let unknown = false;
        for (const id of pending) {
          if (known[id]) { only.add(id); continue; }
          const owner = Object.entries(known).find(([, d]) => d?.rows?.some((r) => r.id === id));
          if (owner) only.add(owner[0]); else unknown = true;
        }
        pending = new Set();
        load(unknown ? undefined : only);
      }, 500);
    });
    return () => { off(); clearTimeout(t); };
  }, [load]);
  return { dbs, setDbs, ready };
}

function eventItem(r) {
  const s = parse(r.props?.start);
  if (!s || Number.isNaN(s.d.getTime())) return null;
  const e = parse(r.props?.end);
  const allDay = !!r.props?.allday || s.allDay;
  const start = allDay ? sod(s.d) : s.d;
  let end;
  if (allDay) { end = e && !Number.isNaN(e.d.getTime()) ? sod(e.d) : start; if (end < start) end = start; }
  else {
    end = e && !Number.isNaN(e.d.getTime()) ? e.d : new Date(start.getTime() + 3600000);
    if (end <= start) end = new Date(start.getTime() + 1800000);
  }
  const cal = CALS.find((c) => c.name === r.props?.cal) || CALS[0];
  return { key: r.id, id: r.id, title: r.title || 'Без названия', start, end, allDay, cal: cal.name, color: cal.color, notes: r.props?.notes || '', source: 'event', done: !!r.props?.done, canDone: true, remind: r.props?.remind };
}

// ---------- layout: columns for overlapping events (nothing ever sits on top of anything else) ----------
function layout(segs) {
  segs.sort((a, b) => a.s - b.s || b.e - a.e);
  const out = [];
  let cluster = [];
  let clusterEnd = -1;
  const flush = () => {
    if (!cluster.length) return;
    const ends = [];
    for (const sg of cluster) {
      let c = ends.findIndex((end) => end <= sg.s);
      if (c < 0) { c = ends.length; ends.push(sg.e); } else ends[c] = sg.e;
      sg.col = c;
    }
    const n = ends.length;
    for (const sg of cluster) {
      let span = 1;
      while (sg.col + span < n && !cluster.some((o) => o !== sg && o.col === sg.col + span && o.s < sg.e && o.e > sg.s)) span++;
      sg.n = n; sg.span = span;
      out.push(sg);
    }
    cluster = []; clusterEnd = -1;
  };
  for (const sg of segs) {
    if (cluster.length && sg.s >= clusterEnd) flush();
    cluster.push(sg);
    clusterEnd = Math.max(clusterEnd, sg.e);
  }
  flush();
  return out;
}

// ---------- the page ----------
export default function Calendar() {
  const phone = useMobile();
  const root = useRef(null);
  const width = useWidth(root);
  const mobile = phone || width < 620; // compact layout: no side rail, 3-day view, short labels
  const now = useNow();
  const { dbs, setDbs, ready } = useCalData();
  const [viewRaw, setView] = usePersist('view', 'week');
  const [cursor, setCursor] = useState(() => sod(nowWall()));
  const [hiddenCals, setHiddenCals] = usePersist('hiddenCals', []);
  const [layerOn, setLayerOn] = usePersist('layerOn', {});
  const [hour, setHour] = usePersist('hour', HOUR_DEFAULT);   // row height of the time grid
  const [colW, setColW] = usePersist('colW', null);            // day column width (null = fit)
  const [rowH, setRowH] = usePersist('rowH', null);            // month week-row height (null = fit)
  const [editor, setEditor] = useState(null);
  const [railOpen, setRailOpen] = useState(false);
  const eventsDb = dbs.events;

  const treeLoaded = useStore((st) => st.treeLoaded);
  useEffect(() => { if (treeLoaded) ensureEvents(); }, [treeLoaded]);

  const view = mobile ? (viewRaw === 'week' ? 'days3' : viewRaw) : (viewRaw === 'days3' ? 'week' : viewRaw);

  // layers = other databases that carry a date
  const layers = useMemo(() => Object.entries(dbs)
    .filter(([id, d]) => id !== 'events' && d?.schema)
    .map(([id, d]) => ({ id, db: d, prop: d.schema.find((p) => p.type === 'date' && p.id !== 'synced') }))
    .filter((l) => l.prop)
    .map((l, i) => ({ ...l, doneProp: l.db.schema.find((p) => p.type === 'checkbox' && (p.id === 'done' || FINISHED.test(p.name))), title: l.db.title || 'База', icon: l.db.icon, color: LAYER_COLORS[i % LAYER_COLORS.length], on: layerOn[l.id] ?? DUE.test(l.prop.name) })), [dbs, layerOn]);

  const items = useMemo(() => {
    const out = [];
    for (const r of eventsDb?.rows || []) {
      const it = eventItem(r);
      if (it && !hiddenCals.includes(it.cal)) out.push(it);
    }
    for (const l of layers) {
      if (!l.on) continue;
      for (const r of l.db.rows || []) {
        const s = parse(r.props?.[l.prop.id]);
        if (!s || Number.isNaN(s.d.getTime())) continue;
        const start = s.allDay ? sod(s.d) : s.d;
        out.push({
          key: `${l.id}:${r.id}`, id: r.id, title: r.title || 'Без названия', start, end: s.allDay ? start : new Date(start.getTime() + 2700000),
          allDay: s.allDay, color: l.color, source: 'row', layer: l, cal: l.title,
          done: !!(l.doneProp && r.props?.[l.doneProp.id]), canDone: !!l.doneProp,
        });
      }
    }
    return out;
  }, [eventsDb, layers, hiddenCals]);

  // ----- range of the current view -----
  const days = useMemo(() => {
    if (view === 'day') return [cursor];
    if (view === 'days3') return [0, 1, 2].map((i) => addD(cursor, i));
    if (view === 'week') { const m = mondayOf(cursor); return Array.from({ length: 7 }, (_, i) => addD(m, i)); }
    const first = monthOf(cursor);
    const last = monthOf(cursor, 1, 0);
    const start = mondayOf(first);
    const weeks = Math.ceil((((last - start) / 86400000) + 1) / 7);
    return Array.from({ length: weeks * 7 }, (_, i) => addD(start, i));
  }, [view, cursor]);

  const shift = (dir) => setCursor((c) => {
    if (view === 'month') return monthOf(c, dir);
    return addD(c, dir * (view === 'day' ? 1 : view === 'days3' ? 3 : 7));
  });
  const goToday = () => setCursor(sod(nowWall()));
  const openDay = (d) => { setCursor(sod(d)); setView('day'); };

  const title = useMemo(() => {
    const a = view === 'month' ? cursor : days[0];
    const b = view === 'month' ? cursor : days[days.length - 1];
    if (view === 'day') return { main: `${dayMonth(a.getUTCDate(), a.getUTCMonth())}`, sub: `${WD_LONG[(a.getUTCDay() + 6) % 7]}, ${a.getUTCFullYear()}` };
    if (a.getUTCMonth() === b.getUTCMonth()) return { main: MONTHS[a.getUTCMonth()], sub: String(a.getUTCFullYear()) };
    return { main: `${MONTHS_SHORT[a.getUTCMonth()]} – ${MONTHS_SHORT[b.getUTCMonth()]}`, sub: a.getUTCFullYear() === b.getUTCFullYear() ? String(b.getUTCFullYear()) : `${a.getUTCFullYear()} – ${b.getUTCFullYear()}` };
  }, [view, days, cursor]);

  // ----- persistence -----
  const propsOf = (d) => {
    const p = { start: fmt(d.start, d.allDay), end: fmt(d.end, d.allDay), allday: d.allDay, cal: d.cal, notes: d.notes };
    if (d.done !== undefined) p.done = !!d.done;
    if (d.remind !== undefined) p.remind = d.remind;
    return p;
  };
  const mutateEvent = (id, fn) => setDbs((p) => (p.events ? { ...p, events: { ...p.events, rows: p.events.rows.map((r) => (r.id === id ? fn(r) : r)) } } : p));

  const createEvent = async (d) => {
    const props = Object.fromEntries(Object.entries(propsOf(d)).filter(([, v]) => v !== null));
    try {
      const r = await api.create({ db_id: 'events', title: d.title.trim() || 'Новое событие', props });
      setDbs((p) => (p.events ? { ...p, events: { ...p.events, rows: [...p.events.rows, { ...r, props: { ...props, ...(r.props || {}) } }] } } : p));
    } catch (e) { toast('Не удалось создать событие'); }
  };
  const saveEvent = async (id, d) => {
    const props = propsOf(d);
    const title = d.title.trim() || 'Без названия';
    mutateEvent(id, (r) => ({ ...r, title, props: { ...r.props, ...props } }));
    try { await api.update(id, { title, props }); } catch { toast('Не удалось сохранить'); }
  };
  const moveItem = async (it, start, end) => {
    if (it.source === 'event') {
      const d = { title: it.title, start, end, allDay: it.allDay, cal: it.cal, notes: it.notes, done: it.done, remind: it.remind };
      return saveEvent(it.id, d);
    }
    const value = fmt(start, it.allDay);
    setDbs((p) => ({ ...p, [it.layer.id]: { ...p[it.layer.id], rows: p[it.layer.id].rows.map((r) => (r.id === it.id ? { ...r, props: { ...r.props, [it.layer.prop.id]: value } } : r)) } }));
    try { await api.update(it.id, { props: { [it.layer.prop.id]: value } }); } catch { toast('Не удалось перенести'); }
  };
  const [pop, setPop] = useState(null);
  const toggleDone = async (it, el) => {
    if (!it.canDone) return;
    const next = !it.done;
    const propId = it.source === 'event' ? 'done' : it.layer.doneProp.id;
    const apply = (v) => (it.source === 'event'
      ? mutateEvent(it.id, (r) => ({ ...r, props: { ...r.props, done: v } }))
      : setDbs((p) => ({ ...p, [it.layer.id]: { ...p[it.layer.id], rows: p[it.layer.id].rows.map((r) => (r.id === it.id ? { ...r, props: { ...r.props, [propId]: v } } : r)) } })));
    apply(next);
    if (next) {
      celebrate(el?.getBoundingClientRect?.(), { color: el ? accentOf(el) : undefined });
      setPop(it.key); setTimeout(() => setPop((k) => (k === it.key ? null : k)), 900);
      const day = ymd(it.start);
      const mates = items.filter((x) => x.canDone && ymd(x.start) === day);
      if (mates.length >= 2 && mates.every((x) => x.key === it.key || x.done)) {
        setTimeout(() => { shower(); toast('День закрыт — всё выполнено'); }, 320);
      }
    }
    try { await api.update(it.id, { props: { [propId]: next } }); } catch { apply(!next); toast('Не удалось сохранить'); }
  };
  const deleteEvent = async (id) => {
    setDbs((p) => (p.events ? { ...p, events: { ...p.events, rows: p.events.rows.filter((r) => r.id !== id) } } : p));
    try { await api.trash(id); toast('Событие в корзине'); } catch { toast('Не удалось удалить'); }
  };

  // ----- editor entry points -----
  const openNew = (start, end, allDay, rect) => setEditor({ isNew: true, anchor: rect, draft: { title: '', start, end, allDay, cal: CALS[0].name, notes: '', done: false } });
  const openItem = (it, rect) => {
    if (it.source === 'row') return openPeek(it.id);
    setEditor({ isNew: false, id: it.id, anchor: rect, draft: { title: it.title, start: it.start, end: it.end, allDay: it.allDay, cal: it.cal, notes: it.notes, done: it.done, remind: it.remind } });
  };
  const newNow = (e) => {
    const rect = e?.currentTarget?.getBoundingClientRect?.() || { left: 200, right: 200, top: 120, bottom: 120 };
    const n0 = nowWall();
    const today = sod(n0).getTime() === cursor.getTime() || view === 'month' ? n0 : atMin(cursor, 9 * 60);
    const start = view === 'month' || sod(today).getTime() === sod(n0).getTime() ? roundUp(n0, 30) : today;
    const base = view === 'month' ? roundUp(n0, 30) : start;
    openNew(base, new Date(base.getTime() + 3600000), false, rect);
  };

  // ----- links from the iPhone widget (gomini://calendar?day=YYYY-MM-DD&new=1): the native shell leaves them in window.__gominiOpen -----
  const openFromWidget = useRef(null);
  openFromWidget.current = () => {
    const o = window.__gominiOpen;
    if (!o) return;
    window.__gominiOpen = null;
    const day = o.day && /^\d{4}-\d{2}-\d{2}$/.test(o.day) ? fromYmd(o.day) : sod(nowWall());
    setCursor(day);
    setView('day');
    if (o.new) {
      const n0 = nowWall();
      const base = sod(day).getTime() === sod(n0).getTime() ? roundUp(n0, 30) : atMin(day, 9 * 60);
      openNew(base, new Date(base.getTime() + 3600000), false, { left: 200, right: 200, top: 120, bottom: 120 });
    }
  };
  useEffect(() => {
    const go = () => openFromWidget.current?.();
    go();
    window.addEventListener('gomini-open', go);
    return () => window.removeEventListener('gomini-open', go);
  }, []);

  // ----- keyboard -----
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (editor) return;
      const k = e.key.toLowerCase();
      if (k === 'arrowleft') { e.preventDefault(); shift(-1); }
      else if (k === 'arrowright') { e.preventDefault(); shift(1); }
      else if (k === 't' || k === 'е') goToday();
      else if (k === 'd' || k === 'в') setView('day');
      else if (k === 'w' || k === 'ц') setView(mobile ? 'days3' : 'week');
      else if (k === 'm' || k === 'ь') setView('month');
      else if (k === 'n' || k === 'т') { e.preventDefault(); newNow(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const pan = usePanels(), side = !mobile && pan.cal > 0;
  const viewOptions = mobile ? [['day', 'День'], ['days3', '3 дня'], ['month', 'Месяц']] : [['day', 'День'], ['week', 'Неделя'], ['month', 'Месяц']];
  const rail = (
    <Rail cursor={cursor} view={view} days={days} setCursor={setCursor} hiddenCals={hiddenCals} setHiddenCals={setHiddenCals}
      layers={layers} layerOn={layerOn} setLayerOn={setLayerOn} items={items} onPick={(d) => { setCursor(sod(d)); setRailOpen(false); }} />
  );

  return (
    <CalCtx.Provider value={{ toggleDone, pop }}>
    <div className={`nc ${mobile ? 'compact' : ''}`} ref={root}>
      <header className="nc-bar">
        <div className="nc-title" key={title.main + title.sub} aria-live="polite">
          <h1>{title.main}</h1><span>{title.sub}</span>
        </div>
        <div className="nc-nav" role="group" aria-label="Навигация по датам">
          <button className="nc-ib" onClick={() => shift(-1)} aria-label="Назад"><Ico n="left" /></button>
          <button className="nc-today" onClick={goToday}>Сегодня</button>
          <button className="nc-ib" onClick={() => shift(1)} aria-label="Вперёд"><Ico n="right" /></button>
        </div>
        <div className="nc-spacer" />
        <div className="seg nc-seg" role="group" aria-label="Вид">
          {viewOptions.map(([v, l]) => (
            <button key={v} className={view === v ? 'on' : ''} aria-pressed={view === v} onClick={() => setView(v)}>
              {view === v && <motion.i layoutId="nc-seg" className="nc-seg-ink" transition={{ type: 'spring', stiffness: 520, damping: 42 }} />}
              <span>{l}</span>
            </button>
          ))}
        </div>
        {<button className="nc-ib nc-layers" onClick={() => (mobile || pan.squeezed ? setRailOpen((o) => !o) : setPanel('cal', { off: side }))} aria-label="Календари и слои" title={side ? 'Спрятать панель календаря' : 'Показать панель календаря'} aria-expanded={side || railOpen}><Ico n="layers" /></button>}
        <button className="btn red small nc-new" aria-label="Новое событие" onClick={newNow}><Ico n="plus" s={mobile ? 22 : 16} />{mobile ? null : 'Событие'}</button>
      </header>
      <div className="nc-body">
        {side && <aside className="nc-rail" aria-label="Календари"><div className="nc-rail-in">{rail}</div></aside>}
        {!mobile && !pan.squeezed && <Grip k="cal" />}
        <AnimatePresence>
          {!side && railOpen && (
            <motion.aside className="nc-rail sheet" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.16 }}><div className="nc-rail-in">{rail}</div></motion.aside>
          )}
        </AnimatePresence>
        <section className="nc-main" aria-label="Календарь">
          {!ready ? <div className="nc-loading">Готовлю календарь</div> : view === 'month'
            ? <MonthGrid rowH={rowH} setRowH={setRowH} days={days} cursor={cursor} items={items} now={now} mobile={mobile} onOpen={openItem} onDay={openDay} onMove={moveItem} onCreate={(day, rect) => openNew(day, day, true, rect)} />
            : <TimeGrid key={view} hour={hour} setHour={setHour} colW={colW} setColW={setColW} days={days} items={items} now={now} onOpen={openItem} onMove={moveItem} onDay={openDay} onCreate={openNew} mobile={mobile} />}
        </section>
      </div>
      <AnimatePresence>
        {editor && (
          <EventEditor key={editor.id || 'new'} editor={editor} mobile={phone} onClose={() => setEditor(null)}
            onCreate={createEvent} onSave={saveEvent} onDelete={deleteEvent} />
        )}
      </AnimatePresence>
    </div>
    </CalCtx.Provider>
  );
}

// ---------- left rail ----------
function NotifyPanel() {
  const { prefs, status } = useNotify();
  const inApp = !!window.GOMINI_NATIVE;
  const hint = !prefs.on ? null
    : status === 'granted' ? (inApp ? 'Придут на телефон, даже когда приложение закрыто' : 'Придут, пока открыта вкладка')
      : status === 'denied' ? (inApp ? 'Выключены в системе: Настройки → GOMINI STUDIO → Уведомления' : 'Заблокированы в настройках браузера для этого сайта')
        : status === 'unsupported' ? 'Этот браузер не умеет уведомления' : null;
  return (
    <div className="nc-rail-sec nc-notify">
      <h2>Напоминания</h2>
      <button className={`nc-tog hue-red ${prefs.on ? 'on' : ''}`} onClick={() => setPrefs({ on: !prefs.on })} role="switch" aria-checked={prefs.on}>
        <span className="nc-sw">{prefs.on && <Ico n="check" s={12} w={3} />}</span><span className="nc-tog-name">Уведомлять о задачах</span>
      </button>
      {prefs.on && (
        <div className="nc-notify-body">
          <label className="nc-notify-row"><span>Заранее</span>
            <select className="input" value={prefs.lead} onChange={(e) => setPrefs({ lead: Number(e.target.value) })}>
              {LEADS.map((m) => <option key={m} value={m}>{m === 0 ? 'В момент начала' : cap(leadText(m))}</option>)}
            </select>
          </label>
          {hint && <p className={`nc-notify-hint ${status === 'denied' ? 'bad' : ''}`}><Ico n="bell" s={13} />{hint}</p>}
          <div className="nc-notify-act">
            {status !== 'granted' && status !== 'denied' && status !== 'unsupported' && <button className="btn red small" onClick={requestPermission}>Разрешить</button>}
            <button className="btn ghost small" onClick={sendTest}>Проверить</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Studio clock: big digits + a small dial, ticking every second ----------
function StudioClockFace() {
  const [t, setT] = useState(() => nowWall());
  useEffect(() => {
    let id;
    const tick = () => { setT(nowWall()); id = setTimeout(tick, 1000 - (Date.now() % 1000) + 15); }; // stay on the second boundary
    id = setTimeout(tick, 1000 - (Date.now() % 1000) + 15);
    return () => clearTimeout(id);
  }, []);
  const h = t.getUTCHours(), m = t.getUTCMinutes(), sec = t.getUTCSeconds();
  const hourAngle = ((h % 12) + m / 60) * 30, minAngle = (m + sec / 60) * 6, secAngle = sec * 6;
  const date = `${dayMonth(t.getUTCDate(), t.getUTCMonth(), 'short')}`;
  return (
    <div className="nc-clk" role="img" aria-label={`Время: ${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`}>
      <svg className="nc-clk-dial" viewBox="0 0 48 48" aria-hidden="true">
        <circle cx="24" cy="24" r="22" className="nc-clk-face" />
        {Array.from({ length: 12 }, (_, i) => <line key={i} x1="24" y1={i % 3 ? 4.6 : 3.6} x2="24" y2={i % 3 ? 6.2 : 7.4} className={i % 3 ? 'nc-clk-tick' : 'nc-clk-tick major'} transform={`rotate(${i * 30} 24 24)`} />)}
        <line x1="24" y1="24" x2="24" y2="13.5" className="nc-clk-h" transform={`rotate(${hourAngle} 24 24)`} />
        <line x1="24" y1="26" x2="24" y2="8.5" className="nc-clk-m" transform={`rotate(${minAngle} 24 24)`} />
        <line x1="24" y1="28" x2="24" y2="7.5" className="nc-clk-s" transform={`rotate(${secAngle} 24 24)`} />
        <circle cx="24" cy="24" r="1.9" className="nc-clk-pin" />
      </svg>
      <div className="nc-clk-time" aria-hidden="true">
        <b>{h % 12 || 12}:{pad(m)}</b>
        <span className="nc-clk-sub"><i>:{pad(sec)}</i><em>{h < 12 ? 'AM' : 'PM'}</em></span>
      </div>
      <div className="nc-clk-meta" aria-hidden="true"><span className="nc-clk-zone">{zoneLabel()}</span><span className="nc-clk-date">{date}</span></div>
    </div>
  );
}

function Rail({ cursor, view, days, setCursor, hiddenCals, setHiddenCals, layers, layerOn, setLayerOn, items, onPick }) {
  const [mini, setMini] = useState(() => monthOf(cursor));
  useEffect(() => { setMini(monthOf(cursor)); }, [cursor]);
  const grid = useMemo(() => {
    const start = mondayOf(mini);
    return Array.from({ length: 42 }, (_, i) => addD(start, i));
  }, [mini]);
  const t = ymd(nowWall());
  const inRange = (d) => { const k = ymd(d); return view !== 'month' && k >= ymd(days[0]) && k <= ymd(days[days.length - 1]); };
  const busy = useMemo(() => new Set(items.map((it) => ymd(it.start))), [items]);
  const toggleCal = (n) => setHiddenCals((h) => (h.includes(n) ? h.filter((x) => x !== n) : [...h, n]));
  return (
    <>
      <StudioClockFace />
      <div className="nc-mini">
        <div className="nc-mini-head">
          <span>{MONTHS[mini.getUTCMonth()]} {mini.getUTCFullYear()}</span>
          <span className="nc-mini-nav">
            <button className="nc-ib sm" onClick={() => setMini(monthOf(mini, -1))} aria-label="Предыдущий месяц"><Ico n="left" s={15} /></button>
            <button className="nc-ib sm" onClick={() => setMini(monthOf(mini, 1))} aria-label="Следующий месяц"><Ico n="right" s={15} /></button>
          </span>
        </div>
        <div className="nc-mini-grid">
          {WD.map((d) => <span key={d} className="nc-mini-wd">{d}</span>)}
          {grid.map((d) => {
            const k = ymd(d);
            return (
              <button key={k} className={`nc-mini-d ${d.getUTCMonth() !== mini.getUTCMonth() ? 'out' : ''} ${k === t ? 'today' : ''} ${inRange(d) ? 'in' : ''} ${busy.has(k) ? 'busy' : ''}`}
                onClick={() => onPick(d)} aria-label={`${dayMonth(d.getUTCDate(), d.getUTCMonth())}`}>{d.getUTCDate()}</button>
            );
          })}
        </div>
      </div>
      <div className="nc-rail-sec">
        <h2>Календари</h2>
        {CALS.map((c) => {
          const on = !hiddenCals.includes(c.name);
          return (
            <button key={c.name} className={`nc-tog hue-${c.color} ${on ? 'on' : ''}`} onClick={() => toggleCal(c.name)} role="switch" aria-checked={on}>
              <span className="nc-sw">{on && <Ico n="check" s={12} w={3} />}</span><span className="nc-tog-name">{c.name}</span>
            </button>
          );
        })}
      </div>
      <NotifyPanel />
      {!!layers.length && (
        <div className="nc-rail-sec">
          <h2>Даты из баз</h2>
          {layers.map((l) => (
            <button key={l.id} className={`nc-tog hue-${l.color} ${l.on ? 'on' : ''}`} onClick={() => setLayerOn((s) => ({ ...s, [l.id]: !l.on }))} role="switch" aria-checked={l.on}>
              <span className="nc-sw">{l.on && <Ico n="check" s={12} w={3} />}</span><span className="nc-tog-name">{l.title}</span>
              <span className="nc-tog-hint">{l.prop.name}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

// ---------- week / day / 3 days ----------
function TimeGrid({ hour: HOUR, setHour, colW, setColW, days, items, now, onOpen, onMove, onDay, onCreate, mobile }) {
  const scroller = useRef(null);
  const cols = useRef([]);
  const dragRef = useRef(null);
  const suppress = useRef(false); // a mouse gesture already handled this click
  const [drag, setDrag] = useState(null);
  const [openAD, setOpenAD] = useState(false);
  const todayKey = ymd(now);
  const n = days.length;

  const perDay = useMemo(() => days.map((day) => {
    const ds = sod(day).getTime();
    const de = ds + 86400000;
    const segs = items.filter((it) => !it.allDay && it.start.getTime() < de && it.end.getTime() > ds).map((it) => {
      let s = Math.max(0, (it.start.getTime() - ds) / 60000);
      let e = Math.min(1440, (it.end.getTime() - ds) / 60000);
      e = Math.max(e, s + MIN_DUR);
      if (e > 1440) { e = 1440; s = Math.min(s, 1440 - MIN_DUR); }
      return { it, s, e };
    });
    const k = ymd(day);
    const allDay = items.filter((it) => it.allDay && ymd(it.start) <= k && ymd(it.end) >= k);
    return { day, allDay, laid: layout(segs) };
  }), [days, items]);

  // start position: around "now" when today is visible, otherwise the morning
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();
    const showsToday = days.some((d) => ymd(d) === todayKey);
    el.scrollTop = Math.max(0, ((showsToday ? nowMin - 90 : 7 * 60)) / 60 * HOUR);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const minuteAt = (y, el, floor = false) => {
    const r = el.getBoundingClientRect();
    const m = ((y - r.top) / HOUR) * 60;
    const v = (floor ? Math.floor(m / SNAP) : Math.round(m / SNAP)) * SNAP;
    return Math.max(0, Math.min(1440, v));
  };
  const colAt = (x) => {
    let best = 0;
    cols.current.forEach((el, i) => { if (el && x >= el.getBoundingClientRect().left) best = i; });
    return best;
  };

  const begin = (e, mode, data) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY;
    const baseEl = cols.current[data.dayIdx];
    const anchor = minuteAt(y0, baseEl, true);
    const grab = data.seg ? minuteAt(y0, baseEl) - data.seg.s : 0;
    const startRect = e.currentTarget.getBoundingClientRect();
    let moved = false;
    const compute = (ev) => {
      const di = mode === 'create' || mode === 'resize' ? data.dayIdx : colAt(ev.clientX);
      const m = minuteAt(ev.clientY, cols.current[di]);
      if (mode === 'create') { const a = Math.min(anchor, m), b = Math.max(anchor, m); return { mode, dayIdx: di, s: a, e: Math.max(b, a + SNAP) }; }
      if (mode === 'resize') return { mode, it: data.seg.it, dayIdx: di, s: data.seg.s, e: Math.max(data.seg.s + SNAP, m) };
      const dur = Math.min(1440, data.seg.e - data.seg.s);
      const s = Math.max(0, Math.min(1440 - dur, m - grab));
      return { mode, it: data.seg.it, dayIdx: di, s, e: s + dur };
    };
    const onMoveEv = (ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      moved = true;
      const d = compute(ev);
      dragRef.current = d;
      setDrag(d);
    };
    const finish = (ev) => {
      window.removeEventListener('pointermove', onMoveEv);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', cancel);
      suppress.current = true; setTimeout(() => { suppress.current = false; }, 80);
      const d = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      const here = { left: ev.clientX, right: ev.clientX, top: ev.clientY, bottom: ev.clientY };
      if (!moved) {
        if (mode === 'create') {
          const s = Math.min(anchor, 1440 - 60);
          return onCreate(atMin(days[data.dayIdx], s), atMin(days[data.dayIdx], s + 60), false, here);
        }
        return onOpen(data.seg.it, startRect);
      }
      if (!d) return;
      if (mode === 'create') return onCreate(atMin(days[d.dayIdx], d.s), atMin(days[d.dayIdx], d.e), false, here);
      const day = days[d.dayIdx];
      if (mode === 'resize') return onMove(d.it, d.it.start, atMin(sod(d.it.start), Math.round((atMin(day, d.e).getTime() - sod(d.it.start).getTime()) / 60000)));
      return onMove(d.it, atMin(day, d.s), atMin(day, d.e));
    };
    const cancel = () => { window.removeEventListener('pointermove', onMoveEv); window.removeEventListener('pointerup', finish); window.removeEventListener('pointercancel', cancel); dragRef.current = null; setDrag(null); };
    window.addEventListener('pointermove', onMoveEv);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cancel);
  };

  const tapCreate = (e, dayIdx) => {
    if (suppress.current || e.target !== e.currentTarget) return;
    const s = Math.min(minuteAt(e.clientY, e.currentTarget, true), 1440 - 60);
    onCreate(atMin(days[dayIdx], s), atMin(days[dayIdx], s + 60), false, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY });
  };

  const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  const maxAll = Math.max(0, ...perDay.map((p) => p.allDay.length));
  // a day with many simultaneous events widens itself (min ~80px per lane) instead of squeezing them into slivers
  const laneMin = mobile ? 60 : 80;
  const mins = perDay.map(({ laid }) => {
    const lanes = Math.min(6, Math.max(0, ...laid.map((sg) => sg.n)));
    return Math.max(mobile ? 0 : n > 1 ? 92 : 0, colW && !mobile ? colW : 0, lanes > 1 ? lanes * laneMin : 0);
  });
  const cols_ = `var(--gutter) ${mins.map((m) => (m ? `minmax(${m}px, 1fr)` : 'minmax(0, 1fr)')).join(' ')}`;
  const total = mins.reduce((a, m) => a + m, 0);
  const minW = total ? { minWidth: `calc(var(--gutter) + ${total}px)` } : undefined;

  // drag a day border: every column changes width together (Excel "select all columns"); double-click = fit
  const resizeCols = (e) => {
    const start = cols.current[0]?.getBoundingClientRect().width || 160;
    dragBorder(e, 'col-resize', (dx) => setColW(Math.round(clamp(start + dx, COL_MIN, COL_MAX))));
  };
  // drag the hour gutter: every row grows by the drag distance; double-click = default
  const resizeRows = (e) => {
    const h0 = HOUR;
    dragBorder(e, 'row-resize', (_, dy) => setHour(Math.round(clamp(h0 + dy, HOUR_MIN, HOUR_MAX))));
  };
  useEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const wheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      setHour((h) => Math.round(clamp(h * (e.deltaY < 0 ? 1.08 : 0.92), HOUR_MIN, HOUR_MAX)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [setHour]);

  return (
    <div className="nc-tg" ref={scroller}>
      <div className="nc-tg-head" style={{ gridTemplateColumns: cols_, ...minW }}>
        <div className="nc-gutter-cell" />
        {perDay.map(({ day }) => {
          const k = ymd(day);
          return (
            <div key={k} className="nc-dhc">
              <button className={`nc-dh ${k === todayKey ? 'today' : ''}`} onClick={() => onDay(day)} aria-label={`${dayMonth(day.getUTCDate(), day.getUTCMonth())}, открыть день`}>
                <span className="nc-dh-wd">{WD[(day.getUTCDay() + 6) % 7]}</span>
                <span className="nc-dh-num">{day.getUTCDate()}</span>
              </button>
              {!mobile && <i className="nc-cr" title="Потяни — ширина столбцов. Двойной клик — по размеру окна" onPointerDown={resizeCols} onDoubleClick={() => setColW(null)} aria-hidden="true" />}
            </div>
          );
        })}
        {maxAll > 0 && <div className="nc-gutter-cell nc-ad-label">весь день</div>}
        {maxAll > 0 && perDay.map(({ day, allDay }) => (
          <div key={ymd(day)} className="nc-ad" onClick={(e) => e.target === e.currentTarget && onCreate(day, day, true, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY })}>
            {(openAD ? allDay : allDay.slice(0, mobile ? 2 : 3)).map((it) => <Chip key={it.key} it={it} onOpen={onOpen} />)}
            {allDay.length > (mobile ? 2 : 3) && <button className="nc-more" onClick={() => setOpenAD((o) => !o)} aria-expanded={openAD}>{openAD ? 'свернуть' : `ещё ${allDay.length - (mobile ? 2 : 3)}`}</button>}
          </div>
        ))}
      </div>
      <div className="nc-tg-body" style={{ gridTemplateColumns: cols_, height: 24 * HOUR, '--hour': `${HOUR}px`, ...minW }}>
        <div className="nc-hours" aria-hidden="true">
          {!mobile && <i className="nc-rr" title="Потяни — высота строк. Двойной клик — сбросить" onPointerDown={resizeRows} onDoubleClick={() => setHour(HOUR_DEFAULT)} />}
          {Array.from({ length: 23 }, (_, i) => <span key={i} style={{ top: (i + 1) * HOUR }}>{hourLabel(i + 1)}</span>)}
        </div>
        {perDay.map(({ day, laid }, di) => {
          const k = ymd(day);
          const wk = (day.getUTCDay() + 6) % 7 >= 5;
          return (
            <div key={k} ref={(el) => { cols.current[di] = el; }} className={`nc-col ${wk ? 'wk' : ''} ${k === todayKey ? 'today' : ''}`}
              onPointerDown={(e) => e.target === e.currentTarget && begin(e, 'create', { dayIdx: di })} onClick={(e) => tapCreate(e, di)}>
              {laid.map((sg, li) => {
                const ghosted = drag && drag.mode !== 'create' && drag.it.key === sg.it.key;
                return <EvBlock key={sg.it.key} idx={li} suppress={suppress} sg={sg} hour={HOUR} now={now} dim={ghosted} begin={(e, mode) => begin(e, mode, { dayIdx: di, seg: sg })} onOpen={onOpen} />;
              })}
              {drag && drag.dayIdx === di && (
                <div className={`nc-ev ghost hue-${drag.mode === 'create' ? 'red' : drag.it.color}`} style={{ top: (drag.s / 60) * HOUR, height: Math.max(((drag.e - drag.s) / 60) * HOUR - 1, 14) }}>
                  <b>{drag.mode === 'create' ? 'Новое событие' : drag.it.title}</b>
                  <span>{range12(atMin(day, drag.s), atMin(day, drag.e))}</span>
                </div>
              )}
              {k === todayKey && <div className="nc-now" style={{ top: (nowMin / 60) * HOUR }} aria-hidden="true" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function EvBlock({ suppress, sg, idx = 0, hour: HOUR, now, dim, begin, onOpen }) {
  const { it } = sg;
  const { pop } = useContext(CalCtx);
  const h = ((sg.e - sg.s) / 60) * HOUR - 1;
  const past = it.end < now;
  const tight = h < 40;
  const GAP = 2;
  return (
    <div className={`nc-ev hue-${it.color} ${it.source === 'row' ? 'row' : ''} ${past ? 'past' : ''} ${dim ? 'dim' : ''} ${tight ? 'tight' : ''} ${sg.n >= 3 ? 'crowded' : ''} ${it.done ? 'done' : ''} ${pop === it.key ? 'just' : ''}`}
      style={{ '--i': Math.min(idx, 14), top: (sg.s / 60) * HOUR, height: h, left: `calc(${(sg.col / sg.n) * 100}% + ${GAP}px)`, width: `calc(${(sg.span / sg.n) * 100}% - ${GAP * 2}px)` }}
      role="button" tabIndex={0} title={`${it.title}\n${range12(it.start, it.end)}`} aria-label={`${it.title}, ${range12(it.start, it.end)}`}
      onPointerDown={(e) => begin(e, 'move')}
      onClick={(e) => !suppress.current && onOpen(it, e.currentTarget.getBoundingClientRect())}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen(it, e.currentTarget.getBoundingClientRect()))}>
      <div className="nc-ev-h">
        <DoneBtn it={it} size={tight ? 15 : 17} />
        <b><i className="nc-st">{it.title}</i></b>
      </div>
      <span className="nc-ev-t">{tight ? t12(it.start) : range12(it.start, it.end)}</span>
      {it.source === 'event' && <i className="nc-rz" onPointerDown={(e) => begin(e, 'resize')} aria-hidden="true" />}
    </div>
  );
}

function Chip({ it, onOpen }) {
  const { pop } = useContext(CalCtx);
  return (
    <button title={it.title} className={`nc-chip hue-${it.color} ${it.source === 'row' ? 'row' : ''} ${it.done ? 'done' : ''} ${pop === it.key ? 'just' : ''}`} onClick={(e) => onOpen(it, e.currentTarget.getBoundingClientRect())}>
      <DoneBtn it={it} size={14} /><span className="nc-chip-t"><i className="nc-st">{it.title}</i></span>
    </button>
  );
}

// ---------- month ----------
function MonthGrid({ rowH, setRowH, days, cursor, items, now, mobile, onOpen, onDay, onMove, onCreate }) {
  const { pop } = useContext(CalCtx);
  const [over, setOver] = useState(null);
  const todayKey = ymd(now);
  const limit = mobile ? 2 : rowH ? clamp(Math.floor((rowH - 32) / 21), 1, 9) : 3; // taller rows show more items
  const byDay = useMemo(() => {
    const map = new Map();
    for (const d of days) map.set(ymd(d), []);
    for (const it of items) {
      let d = sod(it.start);
      const last = sod(it.allDay ? it.end : new Date(it.end.getTime() - 1));
      for (let i = 0; d <= last && i < 62; i++, d = addD(d, 1)) map.get(ymd(d))?.push(it);
    }
    for (const list of map.values()) list.sort((a, b) => (b.allDay - a.allDay) || a.start - b.start);
    return map;
  }, [days, items]);
  const drop = (e, day) => {
    e.preventDefault(); setOver(null);
    const key = e.dataTransfer.getData('text/nc');
    const it = items.find((x) => x.key === key);
    if (!it) return;
    const delta = Math.round((sod(day).getTime() - sod(it.start).getTime()) / 86400000);
    if (delta) onMove(it, addD(it.start, delta), addD(it.end, delta));
  };
  return (
    <div className="nc-month">
      <div className="nc-mwd">{WD.map((d) => <span key={d}>{d}</span>)}</div>
      <div className="nc-mgrid" style={{ gridTemplateRows: rowH && !mobile ? `repeat(${days.length / 7}, ${rowH}px)` : `repeat(${days.length / 7}, minmax(${mobile ? 78 : 104}px, 1fr))`, gridAutoRows: rowH && !mobile ? `${rowH}px` : undefined }}>
        {days.map((d, ci) => {
          const k = ymd(d);
          const list = byDay.get(k) || [];
          return (
            <div key={k} style={{ '--i': ci }} className={`nc-cell ${d.getUTCMonth() !== cursor.getUTCMonth() ? 'out' : ''} ${k === todayKey ? 'today' : ''} ${over === k ? 'over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver((o) => (o === k ? null : o))} onDrop={(e) => drop(e, d)}
              onClick={(e) => e.target === e.currentTarget && onCreate(d, e.currentTarget.getBoundingClientRect())}>
              {!mobile && <i className="nc-mrr" title="Потяни — высота строк. Двойной клик — по размеру окна" aria-hidden="true"
                onPointerDown={(e) => { const h0 = e.currentTarget.parentElement.getBoundingClientRect().height; dragBorder(e, 'row-resize', (_, dy) => setRowH(Math.round(clamp(h0 + dy, ROW_MIN, ROW_MAX)))); }}
                onDoubleClick={() => setRowH(null)} />}
              <button className="nc-cnum" onClick={() => onDay(d)} aria-label={`${dayMonth(d.getUTCDate(), d.getUTCMonth())}, открыть день`}>{d.getUTCDate() === 1 && !mobile ? `${dayMonth(d.getUTCDate(), d.getUTCMonth(), 'short')}` : d.getUTCDate()}</button>
              {list.slice(0, limit).map((it) => (
                <button key={it.key} draggable={!mobile} onDragStart={(e) => e.dataTransfer.setData('text/nc', it.key)}
                  className={`nc-mi hue-${it.color} ${it.allDay ? 'all' : ''} ${it.source === 'row' ? 'row' : ''} ${it.end < now ? 'past' : ''} ${it.done ? 'done' : ''} ${pop === it.key ? 'just' : ''}`}
                  onClick={(e) => onOpen(it, e.currentTarget.getBoundingClientRect())}>
                  <DoneBtn it={it} size={mobile ? 13 : 14} />
                  {!it.allDay && <em>{t12(it.start)}</em>}<span><i className="nc-st">{it.title}</i></span>
                </button>
              ))}
              {list.length > limit && <button className="nc-more" onClick={() => onDay(d)}>{`ещё ${list.length - limit}`}</button>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------- editor ----------
function EventEditor({ editor, mobile, onClose, onCreate, onSave, onDelete }) {
  const { isNew, id, anchor } = editor;
  const [d, setD] = useState(editor.draft);
  const ref = useRef(null);
  const dirty = useRef(false);
  const draft = useRef(d);
  const [pos, setPos] = useState(null);
  const [bounce, setBounce] = useState(false);
  const notify = useNotify();
  const calColor = (CALS.find((c) => c.name === d.cal) || CALS[0]).color;
  draft.current = d;

  const patch = (p) => { dirty.current = true; setD((x) => ({ ...x, ...p })); };
  const flush = () => { if (!isNew && dirty.current) { dirty.current = false; onSave(id, draft.current); } };
  useEffect(() => {
    if (isNew || !dirty.current) return undefined;
    const t = setTimeout(flush, 450);
    return () => clearTimeout(t);
  }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { flush(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (mobile || !ref.current) return;
    const w = 360, h = ref.current.offsetHeight;
    let left = anchor.right + 12;
    if (left + w > window.innerWidth - 8) left = anchor.left - w - 12;
    if (left < 8) left = Math.max(8, Math.min(anchor.left, window.innerWidth - w - 8));
    const top = Math.max(8, Math.min(anchor.top - 8, window.innerHeight - h - 8));
    setPos({ left, top });
  }, [mobile, anchor]);

  useEffect(() => {
    const onDown = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    const t = setTimeout(() => document.addEventListener('pointerdown', onDown), 0);
    document.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [onClose]);

  const save = () => { if (isNew) onCreate(d); else flush(); onClose(); };

  const setStartDate = (v) => { if (!v) return; const nd = fromYmd(v); const delta = sod(nd) - sod(d.start); patch({ start: new Date(d.start.getTime() + delta), end: new Date(d.end.getTime() + delta) }); };
  const setEndDate = (v) => { if (!v) return; const nd = fromYmd(v); const e = new Date(d.end); e.setUTCFullYear(nd.getUTCFullYear(), nd.getUTCMonth(), nd.getUTCDate()); patch({ end: e < d.start ? new Date(d.start) : e }); };
  const setTime = (which, v) => {
    if (!v) return;
    const [h, m] = v.split(':').map(Number);
    if (which === 'start') {
      const dur = d.end - d.start; const s = new Date(d.start); s.setUTCHours(h, m, 0, 0);
      patch({ start: s, end: new Date(s.getTime() + dur) });
    } else {
      const e = new Date(d.end); e.setUTCHours(h, m, 0, 0);
      patch({ end: e <= d.start ? new Date(d.start.getTime() + SNAP * 60000) : e });
    }
  };
  const toggleAll = (on) => {
    if (on) patch({ allDay: true, start: sod(d.start), end: sod(d.end) });
    else { const s = atMin(d.start, 9 * 60); patch({ allDay: false, start: s, end: new Date(s.getTime() + 3600000) }); }
  };

  const sheet = (
    <motion.div ref={ref} className={`nc-ed ${mobile ? 'sheet' : ''}`} role="dialog" aria-label={isNew ? 'Новое событие' : 'Событие'}
      style={mobile ? undefined : { left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}
      initial={{ opacity: 0, y: mobile ? 24 : 6, scale: mobile ? 1 : 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: mobile ? 24 : 6 }} transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}>
      <input className="nc-ed-title" autoFocus={isNew || !mobile} aria-label="Название события" placeholder="Название события" value={d.title} onChange={(e) => patch({ title: e.target.value })}
        onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), save())} />
      <div className="nc-ed-rows">
        <div className="nc-ed-row">
          <span className="nc-ed-l">Начало</span>
          <input className="input" type="date" aria-label="Дата начала" value={ymd(d.start)} onChange={(e) => setStartDate(e.target.value)} />
          {!d.allDay && <TimeField value={d.start} onPick={(h, m) => setTime('start', `${h}:${m}`)} label="Время начала" />}
        </div>
        <div className="nc-ed-row">
          <span className="nc-ed-l">Конец</span>
          <input className="input" type="date" aria-label="Дата окончания" value={ymd(d.end)} min={ymd(d.start)} onChange={(e) => setEndDate(e.target.value)} />
          {!d.allDay && <TimeField value={d.end} onPick={(h, m) => setTime('end', `${h}:${m}`)} label="Время окончания" />}
        </div>
        <label className="nc-ed-row nc-check">
          <input type="checkbox" checked={d.allDay} onChange={(e) => toggleAll(e.target.checked)} /><span>Весь день</span>
        </label>
        <div className="nc-ed-row">
          <span className="nc-ed-l">Напомнить</span>
          <select className="input nc-ed-sel" aria-label="Напоминание" value={d.remind === undefined || d.remind === null ? '' : String(d.remind)}
            onChange={(e) => patch({ remind: e.target.value === '' ? null : Number(e.target.value) })}>
            <option value="">{`По умолчанию (${leadText(notify.prefs.lead)})`}</option>
            <option value="-1">Не напоминать</option>
            {LEADS.map((m) => <option key={m} value={m}>{m === 0 ? 'В момент начала' : cap(leadText(m))}</option>)}
          </select>
        </div>
      </div>
      <div className="nc-ed-cals" role="radiogroup" aria-label="Календарь">
        {CALS.map((c) => (
          <button key={c.name} role="radio" aria-checked={d.cal === c.name} className={`nc-pick hue-${c.color} ${d.cal === c.name ? 'on' : ''}`} onClick={() => patch({ cal: c.name })}>
            <span className="nc-sw">{d.cal === c.name && <Ico n="check" s={12} w={3} />}</span>{c.name}
          </button>
        ))}
      </div>
      <textarea className="input nc-ed-notes" rows={2} aria-label="Заметки" placeholder="Заметки" value={d.notes} onChange={(e) => patch({ notes: e.target.value })} />
      {!isNew && (
        <button className={`nc-donebar hue-${calColor} ${d.done ? 'on' : ''} ${bounce ? 'popping' : ''}`} role="switch" aria-checked={!!d.done}
          onClick={(e) => {
            const next = !d.done;
            patch({ done: next });
            if (next) { celebrate(e.currentTarget.getBoundingClientRect(), { color: accentOf(e.currentTarget), big: true }); setBounce(true); setTimeout(() => setBounce(false), 700); }
          }}>
          <span className="nc-done on-ish"><DoneGlyph /></span>
          <span className="nc-donebar-t">{d.done ? 'Выполнено' : 'Отметить выполненным'}</span>
        </button>
      )}
      <div className="nc-ed-foot">
        {!isNew && <button className="btn ghost small danger" onClick={() => { onDelete(id); dirty.current = false; onClose(); }}><Ico n="trash" s={16} />Удалить</button>}
        {!isNew && <button className="btn ghost small" onClick={() => { flush(); openPeek(id); onClose(); }}><Ico n="open" s={16} />Страница</button>}
        <span className="nc-spacer" />
        {isNew ? <button className="btn red small" onClick={save}>Создать</button> : <button className="btn small" onClick={save}>Готово</button>}
      </div>
    </motion.div>
  );
  return mobile ? <div className="nc-scrim">{sheet}</div> : sheet;
}

// 12-hour time field: type "3pm", "3:30 PM" or "15:30", or pick from the list
function TimeField({ value, onPick, label }) {
  const [txt, setTxt] = useState(t12full(value));
  const [open, setOpen] = useState(false);
  const list = useRef(null);
  useEffect(() => { if (!open) setTxt(t12full(value)); }, [value, open]);
  useLayoutEffect(() => {
    if (!open || !list.current) return;
    const cur = list.current.querySelector('.on');
    if (cur) list.current.scrollTop = cur.offsetTop - 70;
  }, [open]);
  const commit = () => {
    const p = parseTime(txt);
    if (p) onPick(p[0], p[1]); else setTxt(t12full(value));
  };
  const slots = Array.from({ length: 48 }, (_, i) => [Math.floor(i / 2), (i % 2) * 30]);
  const cur = value.getUTCHours() * 60 + value.getUTCMinutes();
  return (
    <div className="nc-tf">
      <input className="input" aria-label={label} value={txt} inputMode="text" autoComplete="off" spellCheck={false}
        onFocus={(e) => { setOpen(true); e.target.select(); }}
        onChange={(e) => setTxt(e.target.value)}
        onBlur={() => { setOpen(false); commit(); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commit(); setOpen(false); e.currentTarget.blur(); } }} />
      {open && (
        <div className="nc-tf-list" ref={list} onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => e.stopPropagation()}>
          {slots.map(([h, m]) => {
            const d = new Date(Date.UTC(2000, 0, 1, h, m));
            return <button key={h * 60 + m} type="button" className={h * 60 + m === cur ? 'on' : ''} onClick={() => { onPick(h, m); setOpen(false); }}>{t12full(d)}</button>;
          })}
        </div>
      )}
    </div>
  );
}
