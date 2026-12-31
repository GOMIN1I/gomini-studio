import { useState } from 'react';
import { api, go, refreshTree, store, toast, useStore } from '../../api.js';
import { ACCENTS, hex } from '../../pagestyle.js';
import { makeBase } from '../../tobase.js';
import ColorPicker from '../ColorPicker.jsx';
import { Modal } from '../ui.jsx';
import { SKINS, VIEW_TYPES, viewDefaults } from './logic.js';
import { TEMPLATES } from './templates.js';

/** A small drawing of what the view does. */
function Mini({ kind }) {
  const b = (x, y, w, h, o = 1, r = 2) => <rect key={`${x}-${y}-${w}`} x={x} y={y} width={w} height={h} rx={r} opacity={o} />;
  const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const art = {
    table: rows(4, (i) => [b(6, 8 + i * 12, 34, 5, 0.75), b(46, 8 + i * 12, 20, 5, 0.35), b(72, 8 + i * 12, 22, 5, 0.35)]),
    ledger: rows(4, (i) => [<path key={`l${i}`} d={`M6 ${17 + i * 12}H94`} stroke="currentColor" strokeWidth=".8" opacity=".5" />, b(6, 9 + i * 12, 30, 4, 0.7, 0), b(74, 9 + i * 12, 20, 4, 1, 0)]),
    heat: rows(4, (i) => rows(4, (j) => b(6 + j * 23, 6 + i * 12, 20, 9, [0.2, 0.9, 0.5, 0.35, 0.7, 0.25, 1, 0.45, 0.3, 0.6, 0.2, 0.8, 0.95, 0.4, 0.55, 0.15][i * 4 + j]))),
    plates: rows(3, (i) => [b(6, 6 + i * 17, 88, 13, 0.2, 5), b(6, 6 + i * 17, 4, 13, 1, 2), b(16, 10 + i * 17, 34, 5, 0.8)]), air: rows(3, (i) => [b(6, 10 + i * 17, 40, 6, 0.85, 3), b(70, 10 + i * 17, 24, 6, 0.3, 3)]),
    terminal: rows(4, (i) => <text key={i} x="6" y={15 + i * 12} fontSize="9" fontFamily="monospace" opacity={0.95 - i * 0.15}>{['> row_01 ok', '> row_02 ok', '> row_03 --', '> _'][i]}</text>),
    board: rows(3, (i) => rows(3 - (i % 2), (j) => b(6 + i * 31, 6 + j * 17, 26, 13, 0.35 + i * 0.25, 3))), gallery: rows(6, (i) => b(6 + (i % 3) * 31, 6 + Math.floor(i / 3) * 26, 26, 22, 0.35 + ((i * 3) % 5) * 0.14, 4)),
    list: rows(4, (i) => [<circle key={`c${i}`} cx="11" cy={11 + i * 12} r="3.5" fill="none" stroke="currentColor" />, b(20, 9 + i * 12, 60 - i * 8, 4, 0.7)]), calendar: rows(20, (i) => b(6 + (i % 5) * 18, 6 + Math.floor(i / 5) * 13, 15, 10, i === 7 || i === 13 ? 1 : 0.2)),
    bar: rows(4, (i) => b(6, 7 + i * 13, [84, 62, 40, 22][i], 8, 1 - i * 0.18, 3)), donut: <circle cx="50" cy="30" r="18" fill="none" stroke="currentColor" strokeWidth="9" strokeDasharray="70 4 24 200" />, line: <path d="M6 48 C22 44 26 22 42 28 S66 42 74 18 L94 10" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />,
    radial: rows(3, (i) => <circle key={i} cx="50" cy="30" r={24 - i * 7} fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" opacity={1 - i * 0.25} strokeDasharray={`${[110, 70, 34][i]} 300`} transform="rotate(-90 50 30)" />),
    tiles: [b(6, 6, 46, 48, 0.95, 3), b(55, 6, 39, 26, 0.6, 3), b(55, 35, 20, 19, 0.4, 3), b(78, 35, 16, 19, 0.25, 3)], timeline: [b(6, 8, 36, 8, 0.5, 4), b(26, 21, 46, 8, 1, 4), b(58, 34, 24, 8, 0.7, 4), b(76, 47, 18, 8, 0.35, 4)],
    year: rows(60, (i) => b(6 + Math.floor(i / 5) * 7.4, 8 + (i % 5) * 9, 5.6, 7, [0.15, 0.4, 0.8, 0.2, 1, 0.3, 0.15][(i * 5) % 7], 1.5)), pulse: [b(6, 6, 42, 28, 0.9, 4), b(52, 6, 42, 12, 0.35, 4), b(52, 22, 42, 12, 0.35, 4), b(6, 39, 88, 15, 0.2, 4)],
    poster: <><text x="5" y="26" fontSize="24" fontWeight="800">АФИ</text><text x="5" y="52" fontSize="24" fontWeight="800" opacity=".4">ША</text></>,
  };
  return <svg viewBox="0 0 100 60" fill="currentColor" aria-hidden="true">{art[kind]}</svg>;
}
const SETS = [
  ['Таблица', SKINS.map(([skin, t]) => [t, skin || 'table', { type: 'table', skin }])],
  ['Диаграммы', [['Полосы', 'bar'], ['Кольцо', 'donut'], ['Линия', 'line'], ['Орбиты', 'radial'], ['Мозаика', 'tiles']].map(([t, k]) => [t, k, { type: 'chart', chart: k }])],
  ['Время', [['Лента', 'timeline'], ['Год', 'year'], ['Календарь', 'calendar']].map(([t, k]) => [t, k, { type: k }])],
  ['Карточки', [['Доска', 'board'], ['Галерея', 'gallery'], ['Афиша', 'poster'], ['Пульс', 'pulse'], ['Список', 'list']].map(([t, k]) => [t, k, { type: k }])],
];
/** «Преобразить»: the same rows, another look. Works on the open view, so nothing is lost and it can be switched back. */
export function Looks({ open, onClose, ctx }) {
  const { db, view, setView } = ctx, [pick, setPick] = useState(false);
  const can = (p) => ({ board: 'select', timeline: 'date', year: 'date', calendar: 'date' }[p.type] ? db.schema.some((x) => x.type === { board: 'select', timeline: 'date', year: 'date', calendar: 'date' }[p.type]) : p.chart === 'line' ? db.schema.some((x) => x.type === 'date') : true);
  const apply = (p) => { const base = { ...viewDefaults(p.type, db.schema) }; for (const k of Object.keys(base)) if (view[k] && p.type === view.type) delete base[k]; const line = p.chart === 'line' && db.schema.find((x) => x.id === (view.type === 'chart' && view.x))?.type !== 'date'; setView({ ...base, skin: '', ...p, ...(line ? { x: db.schema.find((x) => x.type === 'date').id } : {}) }); };
  const on = (p) => view.type === p.type && (p.type !== 'table' || (view.skin || '') === p.skin) && (p.type !== 'chart' || view.chart === p.chart);
  return (
    <Modal open={open} onClose={onClose} width={760} className="looks"><div className="modal-pad">
      <h2>Преобразить<b className="colon">:</b></h2><p className="hint">Записи те же, меняется вид. Вернуть можно в любой момент.</p>
      {SETS.map(([t, list]) => <section key={t}><h3>{t}</h3><div className="lk-grid">{list.map(([name, art, p]) => <button key={name} disabled={!can(p)} title={can(p) ? name : p.type === 'board' ? 'Нужно свойство «Выбор»' : 'Нужно свойство «Дата»'} aria-pressed={on(p)} className={on(p) ? 'on' : ''} onClick={() => apply(p)}><Mini kind={art} /><span>{name}</span></button>)}</div></section>)}
      <div className="row-btns"><button className="btn ghost small" onClick={() => setPick(!pick)}><i className="lk-dot" style={{ background: hex(view.accent) || 'var(--red)' }} />Цвет вида</button>{view.accent && <button className="btn ghost small" onClick={() => setView({ accent: null })}>Как на странице</button>}<span style={{ flex: 1 }} /><button className="btn red" onClick={onClose}>Готово</button></div>
      {pick && <ColorPicker value={view.accent} presets={ACCENTS} onChange={(accent) => setView({ accent })} />}
    </div></Modal>
  );
}
export const viewIcon = (t) => (VIEW_TYPES.some((x) => x[0] === t) ? t : 'table');

/** Ready-made bases. modal: 'templates' or 'templates:<parent page>' */
export function Templates() {
  const modal = useStore((s) => s.modal), open = modal === 'templates' || !!modal?.startsWith?.('templates:'), [demo, setDemo] = useState(true), [busy, setBusy] = useState('');
  const close = () => store.set({ modal: null });
  const make = async (t) => {
    setBusy(t.id);
    try { const id = await makeBase({ title: t.title, icon: t.icon, schema: t.schema, views: t.views, rows: demo ? t.rows() : [], parent_id: modal.split(':')[1] || null, props: { _look: t.look } }); await refreshTree(); close(); go(id); } catch (e) { toast(e.message); } finally { setBusy(''); }
  };
  return (
    <Modal open={open} onClose={close} width={820} className="looks"><div className="modal-pad">
      <h2>Шаблоны<b className="colon">:</b></h2>
      <label className="tp-ex"><input type="checkbox" checked={demo} onChange={(e) => setDemo(e.target.checked)} /> Добавить примеры, чтобы сразу увидеть вид</label>
      <div className="tp-grid">{TEMPLATES.map((t) => { const v = t.views[0]; return <button key={t.id} disabled={!!busy} style={{ '--a': t.look.accent }} onClick={() => make(t)}><Mini kind={v.type === 'chart' ? v.chart : v.skin || v.type} /><b>{t.icon} {t.title}</b><span>{busy === t.id ? 'Собираю…' : t.hint}</span></button>; })}</div>
      <div className="row-btns"><button className="btn ghost small" onClick={async () => { const p = await api.create({ kind: 'database', title: '', icon: '🗂️', parent_id: modal.split(':')[1] || null }); await refreshTree(); close(); go(p.id); }}>Пустая база</button></div>
    </div></Modal>
  );
}
