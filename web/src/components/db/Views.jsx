/* Diagrams, timeline, year map, summary and poster: other ways to look at the same rows. Nothing here changes the data except dragging on the timeline. */
import { Ic } from '../icons.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { openPeek, useStore } from '../../api.js';
import { addDays, fmtCompact, fmtMoney, monthName, monthShort, todayStr } from '../../util.js';
import { AreaChart } from '../charts.jsx';
import { CoverArt } from '../ui.jsx';
import { aggregate, dayOf, fold } from './logic.js';

const ease = [0.16, 1, 0.3, 1];
// Checked for colour blindness and contrast on both of our surfaces; the order is fixed.
export const seriesColor = (i) => `var(--s${(i % 8) + 1})`;
const Pick = ({ label, value, onChange, children }) => <label className="vc-pick">{label}<select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>{children}</select></label>;
const opts = (schema, types) => schema.filter((p) => types.includes(p.type)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>);
const useFormat = (prop, agg) => { const cur = useStore((s) => s.settings.currency) || '₽'; return (v) => (agg !== 'count' && prop?.format === 'money' ? fmtMoney(v, cur) : agg !== 'count' && (prop?.format === 'percent' || prop?.type === 'progress') ? `${Math.round(v)} %` : (Math.round(v * 10) / 10).toLocaleString('ru-RU')); };
const Nothing = ({ children }) => <div className="chart-empty" style={{ minHeight: 160 }}>{children}</div>;

// ---------- diagrams ----------
export const CHARTS = [['bar', 'Полосы'], ['column', 'Столбики'], ['line', 'Линия'], ['donut', 'Кольцо'], ['radial', 'Орбиты'], ['tiles', 'Мозаика'], ['num', 'Цифрами']];
export function ChartView({ ctx }) {
  const { db, view, list, setView } = ctx, kind = view.chart || 'bar';
  const { items, x, y } = useMemo(() => aggregate(list, db.schema, view), [list, db.schema, view]);
  const fmt = useFormat(y, view.agg), isDate = x.type === 'date', name = (k) => (isDate ? monthName(k) : k);
  // a colour belongs to an option, not to its place in the current sorting
  const data = (isDate ? items : fold(items)).map((d, i) => ({ ...d, name: name(d.key), color: d.other || d.slot === undefined && x.options ? 'var(--s0)' : seriesColor(d.slot ?? i) }));
  const total = data.reduce((s, d) => s + Math.max(0, d.value), 0), summed = !y || view.agg !== 'avg', bad = data.some((d) => d.value < 0);
  const share = !summed || bad, picked = share && ['donut', 'tiles'].includes(kind) ? 'bar' : kind === 'line' && !isDate ? 'column' : kind;
  return (
    <div className="vchart">
      <div className="vc-bar">
        <div className="seg" role="radiogroup" aria-label="Вид диаграммы">{CHARTS.filter(([k]) => (k !== 'line' || isDate) && !(share && ['donut', 'tiles'].includes(k))).map(([k, t]) => <button key={k} role="radio" aria-checked={picked === k} className={picked === k ? 'on' : ''} onClick={() => setView({ chart: k })}>{t}</button>)}</div>
        <Pick label="По" value={x.id} onChange={(v) => setView({ x: v })}>{opts(db.schema, ['select', 'multi_select', 'date', 'checkbox', 'title'])}</Pick>
        <Pick label="Считать" value={y ? `${view.agg || 'sum'}:${y.id}` : ''} onChange={(v) => { const [agg, id] = v.split(':'); setView({ y: id || '', agg: agg || 'sum' }); }}>
          <option value="">Записи</option>{db.schema.filter((p) => ['number', 'progress'].includes(p.type)).flatMap((p) => [p.type === 'number' && <option key={`s${p.id}`} value={`sum:${p.id}`}>{`Сумма: ${p.name}`}</option>, <option key={`a${p.id}`} value={`avg:${p.id}`}>{`Среднее: ${p.name}`}</option>])}
        </Pick>
      </div>
      {!data.length ? <Nothing>Здесь появится диаграмма, когда в базе будут записи.</Nothing>
        : picked === 'line' ? <AreaChart height={300} format={fmt} data={data.map((d) => ({ date: `${d.key}-01`, value: d.value }))} label={`${y?.name || 'Записи'} по месяцам`} />
          : picked === 'column' ? <Columns data={data} fmt={fmt} short={(d) => (isDate ? `${monthShort(d.key)} ${d.key.slice(2, 4)}` : d.name)} />
            : picked === 'donut' ? <Donut data={data} total={total} fmt={fmt} /> : picked === 'radial' ? <Radial data={data} fmt={fmt} /> : picked === 'tiles' ? <Tiles data={data} total={total} fmt={fmt} />
              : picked === 'num' ? <table className="vc-table"><thead><tr><th>{x.name}</th><th>{y?.name || 'Записи'}</th></tr></thead><tbody>{data.map((d) => <tr key={d.key}><td>{d.name}</td><td>{fmt(d.value)}</td></tr>)}</tbody></table>
                : <Bars data={data} fmt={fmt} />}
    </div>
  );
}
function useBox() { const ref = useRef(), [w, setW] = useState(640); useEffect(() => { const o = new ResizeObserver(([e]) => setW(e.contentRect.width)); o.observe(ref.current); return () => o.disconnect(); }, []); return [ref, w]; }
const Tip = ({ d, fmt, x, y }) => d && <div className="tip" style={{ left: x, top: y }}><b>{fmt(d.value)}</b><span>{d.name}{d.n ? ` · записей: ${d.n}` : ''}</span></div>;

function Bars({ data, fmt }) {
  const max = Math.max(...data.map((d) => Math.abs(d.value)), 1);
  return <div className="vbars">{data.map((d) => <div key={d.key} className="vbar" title={`${d.name}: ${fmt(d.value)}, записей: ${d.n}`}><span>{d.name}</span><div><i style={{ background: d.color, width: `${(Math.abs(d.value) / max) * 100}%` }} /><b>{fmt(d.value)}</b></div></div>)}</div>;
}
function Columns({ data, fmt, short }) {
  const [ref, w] = useBox(), [hover, setHover] = useState(null), H = 300, pad = { t: 26, b: 30 }, hi = Math.max(0, ...data.map((d) => d.value)), lo = Math.min(0, ...data.map((d) => d.value)), span = hi - lo || 1;
  const gw = w / data.length, bw = Math.min(24, gw - 6), y = (v) => pad.t + ((hi - v) / span) * (H - pad.t - pad.b), every = Math.ceil(data.length / Math.max(1, Math.floor(w / 74)));
  return (
    <div ref={ref} className="chart" style={{ height: H }}>
      <svg width={w} height={H} role="img" aria-label="Столбчатая диаграмма" onMouseLeave={() => setHover(null)}>
        <line x1={0} x2={w} y1={y(0)} y2={y(0)} className="base" />
        {data.map((d, i) => { const cx = i * gw + gw / 2, top = y(Math.max(0, d.value)), h = Math.max(d.value ? 2 : 0, Math.abs(y(d.value) - y(0))); return (
          <g key={d.key} onMouseEnter={() => setHover(i)} opacity={hover == null || hover === i ? 1 : 0.45}>
            <rect x={i * gw} y={0} width={gw} height={H} fill="transparent" />
            <motion.rect x={cx - bw / 2} width={bw} rx={Math.min(4, bw / 2)} fill={d.color} initial={{ height: 0, y: y(0) }} animate={{ height: h, y: top }} transition={{ duration: 0.7, delay: Math.min(i * 0.03, 0.5), ease }} />
            {data.length * 58 < w && <text x={cx} y={top - 8} className="val" textAnchor="middle">{fmt(d.value)}</text>}
            {i % every === 0 && <text x={cx} y={H - 8} className="axis" textAnchor="middle">{short(d).slice(0, Math.max(3, Math.floor((gw * every) / 7.5)))}</text>}
          </g>); })}
      </svg>
      {hover != null && <Tip d={data[hover]} fmt={fmt} x={Math.min(Math.max(hover * gw + gw / 2, 70), w - 70)} y={Math.max(48, y(Math.max(0, data[hover].value)) - 14)} />}
    </div>
  );
}
const polar = (r, a) => [Math.sin(a) * r, -Math.cos(a) * r];
function Legend({ data, fmt, total, hover, setHover }) {
  return <ul className="vlegend">{data.map((d, i) => <li key={d.key} className={hover === i ? 'on' : ''} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}><i style={{ background: d.color }} /><span>{d.name}</span><b>{fmt(d.value)}</b>{total > 0 && <em>{Math.round((d.value / total) * 100)} %</em>}</li>)}</ul>;
}
function Donut({ data, total, fmt }) {
  const [hover, setHover] = useState(null), shown = data.filter((d) => d.value > 0); let at = 0; const cur = hover != null ? data[hover] : null;
  return (
    <div className="vround">
      <svg viewBox="-110 -110 220 220" role="img" aria-label="Кольцевая диаграмма">
        {shown.map((d) => { const size = (d.value / total) * Math.PI * 2, gap = shown.length > 1 ? Math.min(0.024, size / 3) : 0, a = at + gap / 2, b = at + size - gap / 2; at += size; const i = data.indexOf(d), big = b - a > Math.PI ? 1 : 0;
          const [x1, y1] = polar(100, a), [x2, y2] = polar(100, b), [x3, y3] = polar(66, b), [x4, y4] = polar(66, a), full = shown.length === 1;
          return full ? <circle key={d.key} r="83" fill="none" stroke={d.color} strokeWidth="34" /> : <motion.path key={d.key} d={`M${x1},${y1}A100,100 0 ${big} 1 ${x2},${y2}L${x3},${y3}A66,66 0 ${big} 0 ${x4},${y4}Z`} fill={d.color} initial={{ opacity: 0, scale: 0.86 }} animate={{ opacity: hover == null || hover === i ? 1 : 0.35, scale: hover === i ? 1.04 : 1 }} transition={{ duration: 0.4, ease }} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />; })}
        <text className="vr-big" textAnchor="middle" y="4">{fmtCompact(cur ? cur.value : total)}</text><text className="vr-sub" textAnchor="middle" y="24">{(cur ? cur.name : 'всего').slice(0, 16)}</text>
      </svg>
      <Legend {...{ data, fmt, total, hover, setHover }} />
    </div>
  );
}
function Radial({ data, fmt }) {
  const [hover, setHover] = useState(null), show = data.slice(0, 8), max = Math.max(...show.map((d) => Math.abs(d.value)), 1), step = Math.min(13, 74 / show.length);
  return (
    <div className="vround">
      <svg viewBox="-110 -110 220 220" role="img" aria-label="Круговые дорожки">
        {show.map((d, i) => { const r = 102 - i * step, len = Math.PI * 2 * r * 0.75, on = (Math.abs(d.value) / max) * len; return (
          <g key={d.key} transform="rotate(-90)" fill="none" strokeWidth={step - 4} strokeLinecap="round" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} opacity={hover == null || hover === i ? 1 : 0.35}>
            <circle r={r} className="vr-track" strokeDasharray={`${len} 9999`} />
            <motion.circle r={r} stroke={d.color} initial={{ strokeDasharray: '0.1 9999' }} animate={{ strokeDasharray: `${Math.max(0.1, on)} 9999` }} transition={{ duration: 1.1, delay: i * 0.06, ease }} />
          </g>); })}
      </svg>
      <Legend {...{ data: show, fmt, total: 0, hover, setHover }} />
    </div>
  );
}
/** Squarified treemap: areas are exact, rectangles stay close to squares. */
export function squarify(items, W, H) {
  const list = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value), sum = list.reduce((s, i) => s + i.value, 0) || 1, k = (W * H) / sum, out = [];
  let x = 0, y = 0, w = W, h = H, row = [];
  const worst = (r, side) => { const s = r.reduce((n, i) => n + i.value * k, 0); return Math.max(...r.map((i) => { const a = i.value * k; return Math.max((side * side * a) / (s * s), (s * s) / (side * side * a)); })); };
  const flush = () => { const s = row.reduce((n, i) => n + i.value * k, 0), wide = w >= h, d = s / (wide ? h : w); let o = 0; for (const i of row) { const l = (i.value * k) / d; out.push(wide ? { ...i, x, y: y + o, w: d, h: l } : { ...i, x: x + o, y, w: l, h: d }); o += l; } if (wide) { x += d; w -= d; } else { y += d; h -= d; } row = []; };
  for (const i of list) { const side = Math.min(w, h); if (row.length && worst([...row, i], side) > worst(row, side)) flush(); row.push(i); }
  if (row.length) flush();
  return out;
}
function Tiles({ data, total, fmt }) {
  const [ref, w] = useBox(), H = 320;
  return <div ref={ref} className="vtiles" style={{ height: H }}>{squarify(data, w, H).map((d, i) => <motion.div key={d.key} title={`${d.name}: ${fmt(d.value)}`} style={{ left: d.x + 1, top: d.y + 1, width: Math.max(0, d.w - 2), height: Math.max(0, d.h - 2), '--a': d.color }} initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: i * 0.04, duration: 0.45, ease }}>{d.w > 84 && d.h > 46 && <><b>{d.name}</b><span>{fmt(d.value)} · {Math.round((d.value / total) * 100)} %</span></>}</motion.div>)}</div>;
}

// ---------- timeline ----------
const DAY = 864e5, num = (d) => Date.parse(`${d}T00:00:00Z`) / DAY;
export function TimelineView({ ctx }) {
  const { db, view, list, setView, updateRow } = ctx, dates = db.schema.filter((p) => p.type === 'date'), start = dates.find((p) => p.id === view.dateProp) || dates[0], end = dates.find((p) => p.id === view.endProp && p.id !== start?.id);
  const zoom = view.zoom || 26, box = useRef(), sel = db.schema.find((p) => p.type === 'select'), [drag, setDrag] = useState(null), moved = useRef(false);
  const rows = start ? list.map((r) => { const a = dayOf(r, start.id); let b = end ? dayOf(r, end.id) : null; if (!b || b < a) b = a; return { r, a, b }; }).filter((x) => x.a).sort((p, q) => p.a.localeCompare(q.a)) : [];
  const today = todayStr(), from = addDays([today, ...rows.map((x) => x.a)].sort()[0], -5), last = [today, ...rows.map((x) => x.b)].sort().at(-1), total = Math.min(900, num(last) - num(from) + 20), at = (d) => (num(d) - num(from)) * zoom;
  useEffect(() => { if (box.current) box.current.scrollLeft = Math.max(0, at(today) - box.current.clientWidth / 3); }, [zoom, start?.id, rows.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!start) return <Nothing>Добавь свойство «Дата», и записи встанут на ленту.</Nothing>;
  const months = []; for (let i = 0; i < total; i++) { const d = addDays(from, i); if (i === 0 || d.endsWith('-01')) months.push([i, d]); }
  const shift = (v, n) => (v && v.length > 10 ? new Date(new Date(v).getTime() + n * DAY).toISOString() : v ? addDays(v, n) : v);
  const grab = (x, side) => (e) => {
    if (e.button) return; e.preventDefault(); e.stopPropagation(); const x0 = e.clientX; let n = 0; moved.current = false;
    const mv = (ev) => { n = Math.round((ev.clientX - x0) / zoom); if (n) moved.current = true; setDrag({ id: x.r.id, n, side }); };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); setDrag(null); if (!n) return; const p = x.r.props, props = side === 'end' ? { [end.id]: shift(p[end.id] || p[start.id], Math.max(n, num(x.a) - num(x.b))) } : { [start.id]: shift(p[start.id], n), ...(end && p[end.id] ? { [end.id]: shift(p[end.id], n) } : {}) }; updateRow(x.r.id, { props }); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  };
  return (
    <div className="vtime">
      <div className="vc-bar"><Pick label="Начало" value={start.id} onChange={(v) => setView({ dateProp: v })}>{opts(db.schema, ['date'])}</Pick><Pick label="Конец" value={end?.id} onChange={(v) => setView({ endProp: v })}><option value="">Один день</option>{opts(db.schema.filter((p) => p.id !== start.id), ['date'])}</Pick>
        <div className="seg" role="radiogroup" aria-label="Масштаб">{[[44, 'Неделя'], [26, 'Месяц'], [9, 'Год']].map(([z, t]) => <button key={z} role="radio" aria-checked={zoom === z} className={zoom === z ? 'on' : ''} onClick={() => setView({ zoom: z })}>{t}</button>)}</div></div>
      <div className="vt-box" ref={box}><div className="vt-in" style={{ width: total * zoom, '--d': `${zoom}px` }}>
        <div className="vt-months">{months.map(([i, d], n) => <div key={d} style={{ width: ((months[n + 1]?.[0] ?? total) - i) * zoom }}><span>{monthShort(d.slice(0, 7))} {d.slice(0, 4)}</span></div>)}</div>
        <i className="vt-now" style={{ left: at(today) + zoom / 2 }} />
        {rows.map((x) => { const me = drag?.id === x.r.id ? drag : null, left = at(x.a) + (me && me.side !== 'end' ? me.n * zoom : 0), width = Math.max(zoom, (num(x.b) - num(x.a) + 1) * zoom + (me?.side === 'end' ? me.n * zoom : 0)), i = sel?.options?.findIndex((o) => o.name === x.r.props[sel.id]) ?? -1; return (
          <div className="vt-row" key={x.r.id}><button className="vt-bar" style={{ left, width, '--a': i >= 0 ? seriesColor(i) : 'var(--red)' }} onPointerDown={grab(x)} onClick={() => { if (!moved.current) openPeek(x.r.id); }} title={`${x.r.title || 'Без названия'}: ${x.a}${x.b !== x.a ? ` … ${x.b}` : ''}`}>{end && <em onPointerDown={grab(x, 'end')} onClick={(e) => e.stopPropagation()} />}</button><span style={{ left: left + width + 8 }}>{x.r.icon} {x.r.title || 'Без названия'}</span></div>); })}
        {!rows.length && <p className="muted pad">{`Ни у одной записи нет даты «${start.name}».`}</p>}
      </div></div>
      {sel?.options?.length > 0 && rows.length > 0 && <ul className="vt-key" aria-label={sel.name}>{sel.options.map((o, i) => rows.some((x) => x.r.props[sel.id] === o.name) && <li key={o.name}><i style={{ background: seriesColor(i) }} />{o.name}</li>)}</ul>}
    </div>
  );
}

// ---------- a year as a map of days ----------
export function YearView({ ctx }) {
  const { db, view, list, setView, newRow } = ctx, date = db.schema.find((p) => p.id === view.dateProp) || db.schema.find((p) => p.type === 'date'), y = db.schema.find((p) => p.id === view.y && p.type === 'number');
  const [year, setYear] = useState(() => Number(todayStr().slice(0, 4))), [pick, setPick] = useState(null), fmt = useFormat(y);
  const days = useMemo(() => { const m = new Map(); if (date) for (const r of list) { const d = dayOf(r, date.id); if (d) { const g = m.get(d) || { v: 0, rows: [] }; g.v += y ? Number(r.props[y.id]) || 0 : 1; g.rows.push(r); m.set(d, g); } } return m; }, [list, date, y]);
  const box = useRef(); useEffect(() => { const el = box.current; if (el) { const n = el.querySelector('.now'); el.scrollLeft = n ? n.offsetLeft - el.clientWidth + 60 : 0; } }, [year, date?.id]);
  if (!date) return <Nothing>Добавь свойство «Дата», и год заполнится.</Nothing>;
  const first = `${year}-01-01`, off = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7, count = num(`${year + 1}-01-01`) - num(first), mine = [...days].filter(([d]) => d.startsWith(String(year))), max = Math.max(1, ...mine.map(([, g]) => Math.abs(g.v)));
  const cells = Array.from({ length: count }, (_, i) => addDays(first, i)), sum = mine.reduce((s, [, g]) => s + g.v, 0);
  let best = 0, run = 0; for (const d of cells) { run = days.has(d) ? run + 1 : 0; best = Math.max(best, run); }
  return (
    <div className="vyear">
      <div className="vc-bar"><div className="cal-nav"><button className="btn ghost small" aria-label="Прошлый год" onClick={() => setYear(year - 1)}><Ic n="left" /></button><b>{year}</b><button className="btn ghost small" aria-label="Следующий год" onClick={() => setYear(year + 1)}><Ic n="right" /></button></div>
        <Pick label="Дата" value={date.id} onChange={(v) => setView({ dateProp: v })}>{opts(db.schema, ['date'])}</Pick><Pick label="Считать" value={y?.id} onChange={(v) => setView({ y: v })}><option value="">Записи</option>{opts(db.schema, ['number'])}</Pick></div>
      <div className="vy-scroll" ref={box}><div className="vy-grid">{cells.map((d, i) => { const g = days.get(d), n = i + off; return <button key={d} aria-label={`${d}: ${g ? fmt(g.v) : 'пусто'}`} title={`${Number(d.slice(8))} ${monthShort(d.slice(0, 7))}: ${g ? fmt(g.v) : 'пусто'}`} className={`${d === todayStr() ? 'now' : ''} ${pick === d ? 'on' : ''}`} style={{ gridColumn: Math.floor(n / 7) + 1, gridRow: (n % 7) + 2, '--v': g ? 0.24 + 0.76 * (Math.abs(g.v) / max) : 0 }} onClick={() => setPick(pick === d ? null : d)} />; })}
        {Array.from({ length: 12 }, (_, m) => { const d = `${year}-${String(m + 1).padStart(2, '0')}`; return <span key={d} style={{ gridColumn: `${Math.floor((num(`${d}-01`) - num(first) + off) / 7) + 1} / span 4`, gridRow: 1 }}>{monthShort(d)}</span>; })}</div></div>
      <p className="vy-sum"><b>{fmt(sum)}</b> за год <b>{mine.length}</b> дней с записями <b>{best}</b> подряд</p>
      {pick && <div className="vy-day"><b>{Number(pick.slice(8))} {monthShort(pick.slice(0, 7))}</b>{(days.get(pick)?.rows || []).map((r) => <button key={r.id} className="chip c-gray" onClick={() => openPeek(r.id)}>{r.icon} {r.title || 'Без названия'}</button>)}<button className="btn ghost small" onClick={() => newRow({ [date.id]: pick })}>+ Запись</button></div>}
    </div>
  );
}

// ---------- pulse: the base sums itself up ----------
export function PulseView({ ctx }) {
  const { db, list } = ctx, S = db.schema, cur = useStore((s) => s.settings.currency) || '₽', first = S.find((p) => p.type === 'date'), tiles = [];
  const f = (p) => (v) => (p.format === 'money' ? fmtMoney(v, cur) : p.format === 'percent' ? `${Math.round(v)} %` : fmtCompact(v));
  tiles.push(<div className="vp big" key="n"><span>Всего</span><strong>{fmtInt(list.length)}</strong><em>{db.title}</em></div>);
  for (const p of S.filter((x) => x.type === 'number').slice(0, 3)) { const v = list.map((r) => r.props[p.id]).filter((x) => x != null && x !== '').map(Number).filter(Number.isFinite); if (v.length) tiles.push(<div className="vp" key={p.id}><span>{p.name}</span><strong>{f(p)(v.reduce((a, b) => a + b, 0) / (p.format === 'percent' ? v.length : 1))}</strong><em>{p.format === 'percent' ? 'в среднем' : `в среднем ${f(p)(v.reduce((a, b) => a + b, 0) / v.length)}`}</em></div>); }
  for (const p of S.filter((x) => x.type === 'checkbox').slice(0, 2)) { const on = list.filter((r) => r.props[p.id]).length, k = list.length ? on / list.length : 0; tiles.push(<div className="vp" key={p.id}><span>{p.name}</span><div className="vp-ring"><svg viewBox="-20 -20 40 40" aria-hidden="true"><circle r="16" className="vr-track" /><motion.circle r="16" transform="rotate(-90)" stroke="var(--red)" initial={{ strokeDasharray: '0 200' }} animate={{ strokeDasharray: `${k * 100.53} 200` }} transition={{ duration: 1, ease }} /></svg><strong>{Math.round(k * 100)} %</strong></div><em>{on} из {list.length}</em></div>); }
  for (const p of S.filter((x) => x.type === 'select').slice(0, 2)) { const { items } = aggregate(list, S, { x: p.id }), d = fold(items, 6); if (list.length) tiles.push(<div className="vp wide" key={p.id}><span>{p.name}</span><div className="vp-stack">{d.map((g, i) => <i key={g.key} title={`${g.key}: ${g.value}`} style={{ flexGrow: g.value, background: g.slot === undefined ? 'var(--s0)' : seriesColor(g.slot ?? i) }} />)}</div><ul>{d.map((g, i) => <li key={g.key}><i style={{ background: g.slot === undefined ? 'var(--s0)' : seriesColor(g.slot ?? i) }} />{g.key}<b>{g.value}</b></li>)}</ul></div>); }
  if (first) { const { items } = aggregate(list, S, { x: first.id }); if (items.length > 1) tiles.push(<div className="vp wide" key="d"><span>{first.name}, по месяцам</span><AreaChart height={130} data={items.slice(-18).map((g) => ({ date: `${g.key}-01`, value: g.value }))} /></div>); }
  return <div className="vpulse">{tiles.map((t, i) => <motion.div key={t.key} className="vp-cell" data-w={t.props.className.split(' ')[1]} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05, duration: 0.5, ease }}>{t}</motion.div>)}</div>;
}

// ---------- poster: titles as headlines ----------
export function PosterView({ ctx }) {
  const { db, list, newRow } = ctx, date = db.schema.find((p) => p.type === 'date'), sel = db.schema.find((p) => p.type === 'select');
  return (
    <div className="vposter">
      {list.map((r, i) => { const d = date && dayOf(r, date.id); return (
        <motion.button key={r.id} onClick={() => openPeek(r.id)} initial={{ opacity: 0, x: -18 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: Math.min(i * 0.04, 0.5), duration: 0.5, ease }}>
          <em>{String(i + 1).padStart(2, '0')}</em><b>{r.title || 'Без названия'}</b><span>{sel && r.props[sel.id]}{d && ` ${Number(d.slice(8))} ${monthShort(d.slice(0, 7))}`}</span>{r.cover && <CoverArt cover={r.cover} />}
        </motion.button>); })}
      <button className="row-add" onClick={() => newRow()}>+ Новая</button>
    </div>
  );
}
