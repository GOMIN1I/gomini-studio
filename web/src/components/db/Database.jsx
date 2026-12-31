import { plural, weekdays, months, cap } from '../../i18n.js';
import { Ic, act } from '../icons.jsx';
import { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import { motion, AnimatePresence, LayoutGroup } from 'motion/react';
import { api, useDb, openPeek, go, toast, store } from '../../api.js';
import { Popover, usePop, MenuItem, Chip, CoverArt } from '../ui.jsx';
import { PropDisplay, PropEditor, useRelRows } from './PropValue.jsx';
import { applyView, defaultsFor, FILTER_OPS, opsFor, PROP_TYPES, typeIcon, VIEW_TYPES, viewDefaults, valueOf } from './logic.js';
import { ChartView, PosterView, PulseView, TimelineView, YearView } from './Views.jsx';
import { Looks } from './Looks.jsx';
import { hex, inkOn } from '../../pagestyle.js';
import { COLORS, fmtDate, isVideo, isImage, todayStr, addDays, optColor } from '../../util.js';

const ease = [0.2, 0.8, 0.2, 1];

export function Database({ dbId, viewId, filterProp, filterValue, inline = false }) {
  const { db, setDb } = useDb(dbId);
  const storeKey = `gomini:view:${dbId}:${viewId || ''}:${filterValue || ''}`;
  const [active, setActive] = useState(() => { try { return localStorage.getItem(storeKey) || viewId; } catch { return viewId; } });
  const [q, setQ] = useState('');
  const [looks, setLooks] = useState(false);
  useEffect(() => { try { if (active) localStorage.setItem(storeKey, active); } catch {} }, [active, storeKey]);

  const view = useMemo(() => db && (db.views.find((v) => v.id === active) || db.views.find((v) => v.id === viewId) || db.views[0]), [db, active, viewId]);
  const extra = { filterProp, filterValue, q };
  const list = useMemo(() => (db && view ? applyView(db.rows, db.schema, view, extra) : []), [db, view, filterProp, filterValue, q]);

  const saveDb = useCallback(async (patch) => {
    setDb((d) => ({ ...d, ...patch }));
    await api.setDb(dbId, patch);
  }, [dbId, setDb]);
  const setView = (patch) => saveDb({ views: db.views.map((v) => (v.id === view.id ? { ...v, ...patch } : v)) });
  const updateRow = useCallback(async (rowId, patch) => {
    setDb((d) => ({ ...d, rows: d.rows.map((r) => (r.id === rowId ? { ...r, ...(patch.title != null ? { title: patch.title } : {}), props: { ...r.props, ...(patch.props || {}) } } : r)) }));
    await api.update(rowId, patch);
  }, [setDb]);
  const newRow = async (group, extraProps = {}) => {
    const props = { ...defaultsFor(view, extra, db.schema, group), ...extraProps };
    const r = await api.create({ db_id: dbId, title: '', props });
    setDb((d) => ({ ...d, rows: [...d.rows, { ...r, excerpt: '' }] }));
    openPeek(r.id);
  };

  if (db === false) return <div className="db-missing">База не найдена. Возможно, она удалена.</div>;
  if (!db || !view) return <div className="db-skeleton"><i /><i /><i /></div>;

  const ctx = { db, view, list, updateRow, newRow, saveDb, setView, onSchema: (schema) => saveDb({ schema }) };

  return (
    <div className={`database ${inline ? 'inline' : ''} ${view.type === 'table' && view.skin ? `skin skin-${String(view.skin).replace(/[^a-z]/g, '')}` : ''}`} style={hex(view.accent) ? { '--red': hex(view.accent), '--red-hi': `color-mix(in oklch, ${hex(view.accent)} 88%, white)`, '--red-soft': `color-mix(in oklch, ${hex(view.accent)} 18%, transparent)`, '--on-red': inkOn(hex(view.accent)) } : undefined} contentEditable={false} suppressContentEditableWarning>
      {inline && (
        <button className="db-inline-title" onClick={() => go(db.id)}>
          <span>{db.icon}</span><span>{db.title}</span>{filterValue && <Chip color="gray">{filterValue}</Chip>}<Ic n="out" s={16} />
        </button>
      )}
      <div className="db-bar">
        <ViewTabs db={db} view={view} setActive={setActive} saveDb={saveDb} />
        <div className="db-tools">
          <label className="db-search"><Ic n="search" s={16} /><input type="search" enterKeyHint="search" aria-label="Поиск по базе" placeholder="Поиск" value={q} onChange={(e) => setQ(e.target.value)} /></label>
          <FilterButton ctx={ctx} />
          <SortButton ctx={ctx} />
          <PropsButton ctx={ctx} />
          <Tool icon="shapes" label="Преобразить" onClick={() => setLooks(true)} />
        </div>
        <button className="btn red small db-new" aria-label="Новая запись" onClick={() => newRow()}><Ic n="plus" s={16} /><span>Новая</span></button>
      </div>
      <AnimatePresence mode="wait">
        <motion.div key={view.id + view.type} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18, ease }}>
          {view.type === 'table' && <TableView ctx={ctx} />}
          {view.type === 'board' && <BoardView ctx={ctx} />}
          {view.type === 'gallery' && <GalleryView ctx={ctx} />}
          {view.type === 'list' && <ListView ctx={ctx} />}
          {view.type === 'calendar' && <CalendarView ctx={ctx} />}
          {view.type === 'chart' && <ChartView ctx={ctx} />}
          {view.type === 'timeline' && <TimelineView ctx={ctx} />}
          {view.type === 'year' && <YearView ctx={ctx} />}
          {view.type === 'pulse' && <PulseView ctx={ctx} />}
          {view.type === 'poster' && <PosterView ctx={ctx} />}
        </motion.div>
      </AnimatePresence>
      <Looks open={looks} onClose={() => setLooks(false)} ctx={ctx} />
    </div>
  );
}

/** toolbar button: icon and word on a wide base, icon alone on a narrow one; same height as the search field */
const Tool = ({ icon, label, count, onClick }) => (
  <button className={`tool ${count ? 'on' : ''}`} aria-label={count ? `${label}: ${count}` : label} title={label} onClick={onClick}><Ic n={icon} s={17} /><span>{label}</span>{count > 0 && <b>{count}</b>}</button>
);

// ---------- view tabs ----------
function ViewTabs({ db, view, setActive, saveDb }) {
  const add = usePop();
  const menu = usePop();
  const [menuView, setMenuView] = useState(null);
  const [name, setName] = useState('');
  const strip = useRef();
  useEffect(() => { const box = strip.current, on = box?.querySelector('.on'); if (on) box.scrollLeft = on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2; }, [view.id]);
  return (
    <div className="view-tabs" ref={strip}>
      <LayoutGroup id={`tabs-${db.id}`}>
        {db.views.map((v) => (
          <button key={v.id} className={`view-tab ${v.id === view.id ? 'on' : ''}`}
            onClick={(e) => { if (v.id === view.id) { setMenuView(v); setName(v.name); menu.toggle(e); } else setActive(v.id); }}>
            <Ic n={v.type} s={16} />{v.name}
            {v.id === view.id && <motion.i layoutId="tab-ink" className="tab-ink" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
          </button>
        ))}
      </LayoutGroup>
      <button className="view-tab add" onClick={add.toggle} aria-label="Новое представление" title="Новое представление"><Ic n="plus" s={16} /></button>
      <Popover anchor={add.anchor} open={add.open} onClose={add.close} width={220}>
        <div className="menu-title">Новое представление</div>
        {VIEW_TYPES.map(([t, label]) => (
          <MenuItem key={t} icon={t} onClick={() => {
            const id = Math.random().toString(36).slice(2, 8);
            saveDb({ views: [...db.views, { id, name: label, type: t, ...viewDefaults(t, db.schema) }] });
            setActive(id); add.close();
          }}>{label}</MenuItem>
        ))}
      </Popover>
      <Popover anchor={menu.anchor} open={menu.open} onClose={menu.close} width={260}>
        {menuView && (
          <div className="menu-pad">
            <input className="input" aria-label="Название вида" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name && saveDb({ views: db.views.map((v) => (v.id === menuView.id ? { ...v, name } : v)) })}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
            <div className="menu-title">Вид</div>
            <div className="seg seg-grid">
              {VIEW_TYPES.map(([t, label]) => (
                <button key={t} className={menuView.type === t ? 'on' : ''} aria-pressed={menuView.type === t} aria-label={label} title={label} onClick={() => {
                  const patch = { type: t }, need = viewDefaults(t, db.schema);
                  for (const k of Object.keys(need)) if (!menuView[k]) patch[k] = need[k];
                  const nv = { ...menuView, ...patch };
                  setMenuView(nv);
                  saveDb({ views: db.views.map((v) => (v.id === menuView.id ? nv : v)) });
                }}><Ic n={t} /></button>
              ))}
            </div>
            {menuView.type === 'board' && (
              <>
                <div className="menu-title">Группировать по</div>
                <select className="input" value={menuView.groupBy || ''} onChange={(e) => { const nv = { ...menuView, groupBy: e.target.value }; setMenuView(nv); saveDb({ views: db.views.map((v) => (v.id === nv.id ? nv : v)) }); }}>
                  {db.schema.filter((p) => p.type === 'select').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </>
            )}
            {menuView.type === 'calendar' && (
              <>
                <div className="menu-title">Дата</div>
                <select className="input" value={menuView.dateProp || ''} onChange={(e) => { const nv = { ...menuView, dateProp: e.target.value }; setMenuView(nv); saveDb({ views: db.views.map((v) => (v.id === nv.id ? nv : v)) }); }}>
                  {db.schema.filter((p) => p.type === 'date').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </>
            )}
            <div className="menu-sep" />
            <MenuItem icon="copy" onClick={() => { const id = Math.random().toString(36).slice(2, 8); saveDb({ views: [...db.views, { ...menuView, id, name: `${menuView.name} копия` }] }); setActive(id); menu.close(); }}>Дублировать</MenuItem>
            {db.views.length > 1 && <MenuItem icon="bin" danger onClick={() => { saveDb({ views: db.views.filter((v) => v.id !== menuView.id) }); setActive(db.views.find((v) => v.id !== menuView.id).id); menu.close(); }}>Удалить представление</MenuItem>}
          </div>
        )}
      </Popover>
    </div>
  );
}

// ---------- filter / sort / properties ----------
function FilterButton({ ctx }) {
  const pop = usePop();
  const { db, view, setView } = ctx;
  const filters = view.filter || [];
  const set = (f) => setView({ filter: f });
  return (
    <>
      <Tool icon="filter" label="Фильтр" count={filters.length} onClick={pop.toggle} />
      <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={420} align="end">
        <div className="menu-pad">
          {!filters.length && <div className="muted small">Нет фильтров</div>}
          {filters.map((f, i) => {
            const prop = db.schema.find((p) => p.id === f.prop) || db.schema[0];
            const needsValue = !['empty', 'not_empty', 'checked', 'unchecked', 'overdue', 'this_month'].includes(f.op);
            return (
              <div className="filter-row" key={i}>
                <select className="input" value={f.prop} onChange={(e) => { const p = db.schema.find((x) => x.id === e.target.value); set(filters.map((x, j) => (j === i ? { prop: p.id, op: opsFor(p.type)[0], value: '' } : x))); }}>
                  {db.schema.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <select className="input" value={f.op} onChange={(e) => set(filters.map((x, j) => (j === i ? { ...x, op: e.target.value } : x)))}>
                  {opsFor(prop.type).map((o) => <option key={o} value={o}>{FILTER_OPS[o]}</option>)}
                </select>
                {needsValue && (prop.type === 'select' || prop.type === 'multi_select' ? (
                  <select className="input" value={f.value || ''} onChange={(e) => set(filters.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}>
                    <option value="" />{prop.options.map((o) => <option key={o.id}>{o.name}</option>)}
                  </select>
                ) : (
                  <input className="input" value={f.value ?? ''} placeholder="значение" onChange={(e) => set(filters.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                ))}
                <button className="icon-btn" aria-label="Убрать фильтр" onClick={() => set(filters.filter((_, j) => j !== i))}><Ic n="x" s={16} /></button>
              </div>
            );
          })}
          <button className="btn ghost small" onClick={() => { const p = db.schema[1] || db.schema[0]; set([...filters, { prop: p.id, op: opsFor(p.type)[0], value: '' }]); }}>+ Добавить фильтр</button>
        </div>
      </Popover>
    </>
  );
}

function SortButton({ ctx }) {
  const pop = usePop();
  const { db, view, setView } = ctx;
  const sorts = view.sort || [];
  const set = (s) => setView({ sort: s });
  return (
    <>
      <Tool icon="sort" label="Сортировка" count={sorts.length} onClick={pop.toggle} />
      <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={340} align="end">
        <div className="menu-pad">
          {sorts.map((s, i) => (
            <div className="filter-row" key={i}>
              <select className="input" value={s.prop} onChange={(e) => set(sorts.map((x, j) => (j === i ? { ...x, prop: e.target.value } : x)))}>
                {db.schema.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <select className="input" value={s.dir} onChange={(e) => set(sorts.map((x, j) => (j === i ? { ...x, dir: e.target.value } : x)))}>
                <option value="asc">по возрастанию</option><option value="desc">по убыванию</option>
              </select>
              <button className="icon-btn" aria-label="Убрать сортировку" onClick={() => set(sorts.filter((_, j) => j !== i))}><Ic n="x" s={16} /></button>
            </div>
          ))}
          <button className="btn ghost small" onClick={() => set([...sorts, { prop: db.schema[0].id, dir: 'asc' }])}>+ Добавить сортировку</button>
        </div>
      </Popover>
    </>
  );
}

function PropsButton({ ctx }) {
  const pop = usePop();
  const [edit, setEdit] = useState(null);
  const { db, view, setView, onSchema } = ctx;
  const hidden = view.hidden || [];
  return (
    <>
      <Tool icon="gear" label="Свойства" onClick={(e) => { setEdit(null); pop.toggle(e); }} />
      <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={300} align="end">
        {edit ? <PropSettings db={db} prop={edit} onSchema={onSchema} done={() => setEdit(null)} /> : (
          <div className="menu-pad">
            {db.schema.map((p) => (
              <div className="prop-line" key={p.id}>
                <Ic n={typeIcon(p.type)} s={16} />
                <button className="pl-name" onClick={() => setEdit(p)}>{p.name}</button>
                {p.type !== 'title' && (
                  <button className={`eye ${hidden.includes(p.id) ? 'off' : ''}`} title="Показывать в этом виде" aria-label={`Показывать «${p.name}»`} aria-pressed={!hidden.includes(p.id)}
                    onClick={() => setView({ hidden: hidden.includes(p.id) ? hidden.filter((x) => x !== p.id) : [...hidden, p.id] })}><Ic n={hidden.includes(p.id) ? 'eyeOff' : 'eye'} /></button>
                )}
              </div>
            ))}
            <div className="menu-sep" />
            <button className="btn ghost small" onClick={() => {
              const p = { id: Math.random().toString(36).slice(2, 8), name: 'Новое свойство', type: 'text' };
              onSchema([...db.schema, p]); setEdit(p);
            }}>+ Новое свойство</button>
          </div>
        )}
      </Popover>
    </>
  );
}

export function PropSettings({ db, prop, onSchema, done }) {
  const [p, setP] = useState(prop);
  const [dbs, setDbs] = useState([]);
  useEffect(() => { setDbs(store.get().tree.filter((t) => t.kind === 'database')); }, []);
  const save = (np) => { setP(np); onSchema(db.schema.map((x) => (x.id === prop.id ? np : x))); };
  return (
    <div className="menu-pad">
      <button className="link-back" onClick={done}><Ic n="left" s={16} />Свойства</button>
      <input className="input" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} onBlur={() => save(p)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} autoFocus />
      {p.type !== 'title' && (
        <>
          <div className="menu-title">Тип</div>
          <select className="input" value={p.type} onChange={(e) => {
            const t = e.target.value;
            const np = { ...p, type: t };
            if ((t === 'select' || t === 'multi_select') && !np.options) np.options = [];
            if (t === 'relation' && !np.db) np.db = dbs[0]?.id;
            save(np);
          }}>
            {PROP_TYPES.map(([t, label]) => <option key={t} value={t}>{label}</option>)}
          </select>
        </>
      )}
      {p.type === 'number' && (
        <>
          <div className="menu-title">Формат</div>
          <select className="input" value={p.format || 'int'} onChange={(e) => save({ ...p, format: e.target.value })}>
            <option value="int">Число</option><option value="money">Деньги</option><option value="percent">Проценты</option>
          </select>
        </>
      )}
      {p.type === 'relation' && (
        <>
          <div className="menu-title">Связать с базой</div>
          <select className="input" value={p.db || ''} onChange={(e) => save({ ...p, db: e.target.value })}>
            {dbs.map((d) => <option key={d.id} value={d.id}>{d.icon} {d.title}</option>)}
          </select>
        </>
      )}
      {(p.type === 'select' || p.type === 'multi_select') && (
        <>
          <div className="menu-title">Варианты</div>
          {(p.options || []).map((o, i) => (
            <div className="opt-line" key={o.id}>
              <select className={`color-dot c-${o.color}`} value={o.color} onChange={(e) => save({ ...p, options: p.options.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)) })}>
                {COLORS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <input className="input" defaultValue={o.name} onBlur={(e) => e.target.value && e.target.value !== o.name && save({ ...p, options: p.options.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
              <button className="icon-btn" aria-label={`Удалить вариант ${o.name}`} onClick={() => save({ ...p, options: p.options.filter((_, j) => j !== i) })}><Ic n="x" s={16} /></button>
            </div>
          ))}
          <button className="btn ghost small" onClick={() => save({ ...p, options: [...(p.options || []), { id: Math.random().toString(36).slice(2, 7), name: 'Вариант ' + ((p.options?.length || 0) + 1), color: COLORS[(p.options?.length || 0) % COLORS.length] }] })}>+ Вариант</button>
        </>
      )}
      {p.type !== 'title' && (
        <>
          <div className="menu-sep" />
          <MenuItem icon="bin" danger onClick={() => { if (confirm(`Удалить свойство «${p.name}»? Значения пропадут.`)) { onSchema(db.schema.filter((x) => x.id !== p.id)); done(); } }}>Удалить свойство</MenuItem>
        </>
      )}
    </div>
  );
}

// ---------- shared row bits ----------
const visibleProps = (db, view) => db.schema.filter((p) => p.type !== 'title' && !(view.hidden || []).includes(p.id));

function RowTitle({ row, onRename }) {
  return (
    <button className="row-title" onClick={() => openPeek(row.id)}>
      {row.icon && <span className="ri">{row.icon}</span>}
      <span className={row.title ? '' : 'untitled'}>{row.title || 'Без названия'}</span>
    </button>
  );
}

function CardMedia({ row, db }) {
  if (row.cover) return <CoverArt cover={row.cover} className="card-cover" />;
  const filesProp = db.schema.find((p) => p.type === 'files');
  const f = filesProp && (row.props[filesProp.id] || []).find((x) => isVideo(x.url) || isImage(x.url));
  if (f) return isVideo(f.url)
    ? <video className="cover-art card-cover" src={f.url} muted loop playsInline preload="metadata" onMouseEnter={(e) => e.currentTarget.play()} onMouseLeave={(e) => e.currentTarget.pause()} />
    : <img className="cover-art card-cover" src={f.url} alt="" loading="lazy" />;
  return null;
}

// ---------- table ----------
function TableView({ ctx }) {
  const { db, view, list, updateRow, newRow, onSchema } = ctx;
  const props = visibleProps(db, view);
  const title = db.schema.find((p) => p.type === 'title');
  const [editTitle, setEditTitle] = useState(null);
  const headPop = usePop();
  const [headProp, setHeadProp] = useState(null);
  const heat = useMemo(() => (view.skin !== 'heat' ? null : Object.fromEntries(db.schema.filter((p) => p.type === 'number').map((p) => { const v = list.map((r) => r.props[p.id]).filter((x) => x != null && x !== '').map(Number).filter(Number.isFinite), lo = Math.min(...v), hi = Math.max(...v); return [p.id, (x) => (x == null || x === '' || !v.length ? null : hi === lo ? 0.5 : (Number(x) - lo) / (hi - lo))]; }))), [view.skin, db.schema, list]);
  const mark = view.skin === 'plates' ? db.schema.find((p) => p.type === 'select') : null;
  const sums = view.skin === 'ledger' ? props.filter((p) => p.type === 'number' && p.format !== 'percent') : [];
  return (
    <div className="table-wrap">
      <table className="dbt">
        <thead>
          <tr>
            <th className="th-title" {...act((e) => { setHeadProp(title); headPop.toggle(e); })} role={undefined}><Ic n="title" s={16} />{title.name}</th>
            {props.map((p) => <th key={p.id} {...act((e) => { setHeadProp(p); headPop.toggle(e); })} role={undefined}><Ic n={typeIcon(p.type)} s={16} />{p.name}</th>)}
            <th className="th-add"><button className="icon-btn" aria-label="Добавить свойство" onClick={() => onSchema([...db.schema, { id: Math.random().toString(36).slice(2, 8), name: 'Свойство', type: 'text' }])}><Ic n="plus" s={16} /></button></th>
          </tr>
        </thead>
        <tbody>
          <AnimatePresence initial={false}>
            {list.map((r, i) => (
              <motion.tr key={r.id} layout="position" data-c={mark ? optColor(mark, r.props[mark.id]) : undefined} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0, transition: { delay: Math.min(i * 0.012, 0.25) } }} exit={{ opacity: 0 }}>
                <td className="td-title">
                  {editTitle === r.id ? (
                    <input className="cell-input" autoFocus defaultValue={r.title} onBlur={(e) => { setEditTitle(null); if (e.target.value !== r.title) updateRow(r.id, { title: e.target.value }); }}
                      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
                  ) : (
                    <div className="title-cell">
                      <RowTitle row={r} />
                      <button className="open-btn" onClick={() => setEditTitle(r.id)} title="Переименовать" aria-label="Переименовать"><Ic n="edit" s={14} /></button>
                      <button className="open-btn" onClick={() => openPeek(r.id)}>Открыть</button>
                    </div>
                  )}
                </td>
                {props.map((p) => (
                  <td key={p.id} className={`td-${p.type}`} style={heat?.[p.id] && heat[p.id](r.props[p.id]) != null ? { '--heat': heat[p.id](r.props[p.id]) } : undefined}>
                    <PropEditor prop={p} value={r.props[p.id]} schema={db.schema} onSchema={onSchema} onChange={(v) => updateRow(r.id, { props: { [p.id]: v } })} />
                  </td>
                ))}
                <td />
              </motion.tr>
            ))}
          </AnimatePresence>
        </tbody>
        {sums.length > 0 && <tfoot><tr><td>Итого</td>{props.map((p) => <td key={p.id}>{sums.includes(p) && <PropDisplay prop={p} value={list.reduce((n, r) => n + (Number(r.props[p.id]) || 0), 0)} />}</td>)}<td /></tr></tfoot>}
      </table>
      <button className="row-add" onClick={() => newRow()}>+ Новая запись</button>
      <div className="db-count">{list.length} {plural(list.length, 'запись', 'записи', 'записей')}</div>
      <Popover anchor={headPop.anchor} open={headPop.open} onClose={headPop.close} width={290}>
        {headProp && <PropSettings db={db} prop={headProp} onSchema={onSchema} done={headPop.close} />}
      </Popover>
    </div>
  );
}

export { plural };

// ---------- board ----------
function BoardView({ ctx }) {
  const { db, view, list, updateRow, newRow, onSchema } = ctx;
  const group = db.schema.find((p) => p.id === view.groupBy) || db.schema.find((p) => p.type === 'select');
  const [over, setOver] = useState(null);
  if (!group) return <div className="muted pad">Добавь свойство типа «Выбор», чтобы сгруппировать доску.</div>;
  const cols = [...group.options.map((o) => ({ key: o.name, color: o.color })), { key: null, color: 'gray' }];
  const props = visibleProps(db, view).filter((p) => p.id !== group.id);
  return (
    <div className="board">
      {cols.map((c) => {
        const items = list.filter((r) => (c.key == null ? !r.props[group.id] : r.props[group.id] === c.key));
        if (c.key == null && !items.length) return null;
        return (
          <div key={c.key ?? '__none'} className={`board-col ${over === c.key ? 'over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setOver(c.key); }} onDragLeave={() => setOver(null)}
            onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData('text/row'); if (id) updateRow(id, { props: { [group.id]: c.key } }); }}>
            <div className="col-head"><Chip color={c.color}>{c.key ?? `Без «${group.name}»`}</Chip><span className="count">{items.length}</span></div>
            <LayoutGroup>
              {items.map((r) => (
                <motion.div layout layoutId={r.id} key={r.id} className="card" draggable
                  onDragStart={(e) => e.dataTransfer.setData('text/row', r.id)} {...act(() => openPeek(r.id))} aria-label={r.title || 'Без названия'}
                  transition={{ type: 'spring', stiffness: 500, damping: 35 }}>
                  <CardMedia row={r} db={db} />
                  <div className="card-body">
                    <div className="card-title">{r.icon && <span>{r.icon} </span>}{r.title || <span className="untitled">Без названия</span>}</div>
                    <CardProps row={r} props={props} db={db} updateRow={updateRow} onSchema={onSchema} />
                  </div>
                </motion.div>
              ))}
            </LayoutGroup>
            <button className="col-add" onClick={() => newRow(c.key != null ? { [group.id]: c.key } : {})}>+ Новая</button>
          </div>
        );
      })}
    </div>
  );
}

function CardProps({ row, props, db, updateRow, onSchema, max = 5 }) {
  const shown = props.filter((p) => {
    const v = row.props[p.id];
    if (p.type === 'progress') return v?.total;
    if (p.type === 'checkbox' || p.type === 'files') return false;
    return v != null && v !== '' && !(Array.isArray(v) && !v.length);
  }).slice(0, max);
  return (
    <div className="card-props">
      {shown.map((p) => (
        <div key={p.id} className="cp" onClick={(e) => e.stopPropagation()}>
          <PropEditor prop={p} value={row.props[p.id]} schema={db.schema} onSchema={onSchema} onChange={(v) => updateRow(row.id, { props: { [p.id]: v } })} />
        </div>
      ))}
    </div>
  );
}

// ---------- gallery ----------
function GalleryView({ ctx }) {
  const { db, view, list, updateRow, newRow, onSchema } = ctx;
  const props = visibleProps(db, view);
  return (
    <div className="gallery">
      {list.map((r, i) => (
        <motion.div key={r.id} className="g-card" {...act(() => openPeek(r.id))} aria-label={r.title || 'Без названия'}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2, ease }}>
          <div className="g-media"><CardMedia row={r} db={db} /> {!r.cover && !db.schema.some((p) => p.type === 'files' && r.props[p.id]?.length) && <div className="g-excerpt">{r.excerpt || ''}</div>}</div>
          <div className="card-body">
            <div className="card-title">{r.icon && <span>{r.icon} </span>}{r.title || <span className="untitled">Без названия</span>}</div>
            <CardProps row={r} props={props} db={db} updateRow={updateRow} onSchema={onSchema} max={4} />
          </div>
        </motion.div>
      ))}
      <button className="g-card g-new" onClick={() => newRow()}>+ Новая</button>
    </div>
  );
}

// ---------- list ----------
function ListView({ ctx }) {
  const { db, view, list, updateRow, newRow, onSchema } = ctx;
  const check = db.schema.find((p) => p.type === 'checkbox');
  const props = visibleProps(db, view).filter((p) => p.type !== 'checkbox' && p.type !== 'relation' && p.type !== 'files');
  return (
    <div className="list">
      <AnimatePresence initial={false}>
        {list.map((r) => (
          <motion.div key={r.id} className={`list-row ${check && r.props[check.id] ? 'done' : ''}`} layout="position"
            initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease }}>
            {check && (
              <button role="checkbox" aria-checked={!!r.props[check.id]} aria-label={r.title || 'Без названия'} className={`round-check ${r.props[check.id] ? 'on' : ''}`} onClick={() => updateRow(r.id, { props: { [check.id]: !r.props[check.id] } })}>
                <svg viewBox="0 0 16 16"><path d="M4 8.5l2.6 2.5L12 5.5" /></svg>
              </button>
            )}
            <RowTitle row={r} />
            <div className="list-props">
              {props.map((p) => {
                const v = r.props[p.id];
                if (v == null || v === '' || (Array.isArray(v) && !v.length)) return null;
                return <PropEditor key={p.id} prop={p} value={v} schema={db.schema} onSchema={onSchema} onChange={(nv) => updateRow(r.id, { props: { [p.id]: nv } })} />;
              })}
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
      {!list.length && <div className="empty-state">Здесь пусто: всё сделано</div>}
      <button className="row-add" onClick={() => newRow()}>+ Новая</button>
    </div>
  );
}

// ---------- calendar ----------
const WD = weekdays('short').map(cap);
const MONTHS = months();
function CalendarView({ ctx }) {
  const { db, view, list, updateRow, newRow } = ctx;
  const dateProp = db.schema.find((p) => p.id === view.dateProp) || db.schema.find((p) => p.type === 'date');
  const [cursor, setCursor] = useState(() => todayStr().slice(0, 7));
  const [over, setOver] = useState(null);
  if (!dateProp) return <div className="muted pad">Добавь свойство «Дата».</div>;
  const [y, m] = cursor.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const offset = (first.getDay() + 6) % 7;
  const start = addDays(`${cursor}-01`, -offset);
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const t = todayStr();
  const shiftMonth = (n) => { const d = new Date(y, m - 1 + n, 1); setCursor(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };
  const sel = db.schema.find((p) => p.type === 'select');
  return (
    <div className="calendar">
      <div className="cal-head">
        <div className="cal-month">{MONTHS[m - 1]} <span>{y}</span></div>
        <div className="cal-nav">
          <button className="btn ghost small" aria-label="Прошлый месяц" onClick={() => shiftMonth(-1)}><Ic n="left" /></button>
          <button className="btn ghost small" onClick={() => setCursor(t.slice(0, 7))}>Сегодня</button>
          <button className="btn ghost small" aria-label="Следующий месяц" onClick={() => shiftMonth(1)}><Ic n="right" /></button>
        </div>
      </div>
      <div className="cal-grid">
        {WD.map((d) => <div key={d} className="cal-wd">{d}</div>)}
        {days.map((d) => {
          const items = list.filter((r) => (r.props[dateProp.id] || '').slice(0, 10) === d);
          return (
            <div key={d} className={`cal-day ${d.slice(0, 7) !== cursor ? 'out' : ''} ${d === t ? 'today' : ''} ${over === d ? 'over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setOver(d); }} onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                e.preventDefault(); setOver(null);
                const id = e.dataTransfer.getData('text/row');
                const r = list.find((x) => x.id === id);
                if (r) { const old = r.props[dateProp.id] || ''; updateRow(id, { props: { [dateProp.id]: old.length > 10 ? d + old.slice(10) : d } }); }
              }}>
              <div className="cal-num">{Number(d.slice(8))}<button className="cal-add" aria-label={`Новая запись, ${d}`} onClick={() => newRow({ [dateProp.id]: d })}><Ic n="plus" s={14} /></button></div>
              {items.map((r) => (
                <div key={r.id} className={`cal-item c-${sel ? optColor(sel, r.props[sel.id]) : 'gray'}`} draggable onDragStart={(e) => e.dataTransfer.setData('text/row', r.id)} {...act(() => openPeek(r.id))}>
                  {r.icon && <span>{r.icon} </span>}{r.title || 'Без названия'}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
