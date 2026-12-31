import { locale } from '../../i18n.js';
import { todayStr, addDays } from '../../util.js';
import { instant, toWall, wallYmd } from '../../tz.js';

export const valueOf = (row, prop) => (prop.type === 'title' ? row.title : row.props?.[prop.id]);

export const FILTER_OPS = {
  is: 'равно', is_not: 'не равно', contains: 'содержит', empty: 'пусто', not_empty: 'не пусто',
  checked: 'отмечено', unchecked: 'не отмечено', next_days: 'в ближайшие N дней', past_days: 'за последние N дней',
  overdue: 'просрочено', this_month: 'в этом месяце', gt: 'больше', lt: 'меньше',
};

export function opsFor(type) {
  switch (type) {
    case 'checkbox': return ['checked', 'unchecked'];
    case 'date': return ['next_days', 'past_days', 'overdue', 'this_month', 'empty', 'not_empty'];
    case 'number': return ['gt', 'lt', 'is', 'empty', 'not_empty'];
    case 'select': return ['is', 'is_not', 'empty', 'not_empty'];
    case 'multi_select': case 'relation': return ['contains', 'empty', 'not_empty'];
    default: return ['contains', 'is', 'empty', 'not_empty'];
  }
}

function test(row, prop, f) {
  const v = valueOf(row, prop);
  const empty = v == null || v === '' || (Array.isArray(v) && !v.length);
  const t = todayStr();
  switch (f.op) {
    case 'empty': return empty;
    case 'not_empty': return !empty;
    case 'checked': return !!v;
    case 'unchecked': return !v;
    case 'is': return prop.type === 'number' ? Number(v) === Number(f.value) : String(v ?? '') === String(f.value ?? '');
    case 'is_not': return String(v ?? '') !== String(f.value ?? '');
    case 'contains':
      if (Array.isArray(v)) return v.includes(f.value);
      return String(v ?? '').toLowerCase().includes(String(f.value ?? '').toLowerCase());
    case 'gt': return Number(v) > Number(f.value);
    case 'lt': return Number(v) < Number(f.value);
    case 'next_days': return !empty && v.slice(0, 10) <= addDays(t, Number(f.value) || 7) && (v.slice(0, 10) >= t || !row.props?.done);
    case 'past_days': return !empty && v.slice(0, 10) >= addDays(t, -(Number(f.value) || 7)) && v.slice(0, 10) <= t;
    case 'overdue': return !empty && v.slice(0, 10) < t;
    case 'this_month': return !empty && v.slice(0, 7) === t.slice(0, 7);
    default: return true;
  }
}

export function applyView(rows, schema, view = {}, extra = {}) {
  let out = rows;
  const filters = [...(view.filter || [])];
  if (extra.filterProp && extra.filterValue) {
    const p = schema.find((s) => s.id === extra.filterProp);
    if (p) filters.push({ prop: p.id, op: p.type === 'multi_select' || p.type === 'relation' ? 'contains' : 'is', value: extra.filterValue });
  }
  for (const f of filters) {
    const prop = schema.find((s) => s.id === f.prop);
    if (prop) out = out.filter((r) => test(r, prop, f));
  }
  if (extra.q) {
    const q = extra.q.toLowerCase();
    out = out.filter((r) => r.title.toLowerCase().includes(q) || JSON.stringify(r.props).toLowerCase().includes(q));
  }
  const sorts = view.sort || [];
  if (sorts.length) {
    out = [...out].sort((a, b) => {
      for (const s of sorts) {
        const prop = schema.find((p) => p.id === s.prop);
        if (!prop) continue;
        const c = compare(valueOf(a, prop), valueOf(b, prop), prop);
        if (c) return s.dir === 'desc' ? -c : c;
      }
      return 0;
    });
  }
  return out;
}

function compare(a, b, prop) {
  const ea = a == null || a === '', eb = b == null || b === '';
  if (ea && eb) return 0;
  if (ea) return 1;
  if (eb) return -1;
  if (prop.type === 'select') {
    const ia = prop.options.findIndex((o) => o.name === a), ib = prop.options.findIndex((o) => o.name === b);
    return ia - ib;
  }
  if (prop.type === 'number') return Number(a) - Number(b);
  if (prop.type === 'checkbox') return (a ? 1 : 0) - (b ? 1 : 0);
  if (prop.type === 'progress') return (a.total ? a.done / a.total : 0) - (b.total ? b.done / b.total : 0);
  return String(a).localeCompare(String(b), locale());
}

export const PROP_TYPES = [
  ['text', 'Текст'], ['number', 'Число'], ['select', 'Выбор'], ['multi_select', 'Мультивыбор'],
  ['date', 'Дата'], ['checkbox', 'Галочка'], ['url', 'Ссылка'], ['files', 'Файлы и медиа'],
  ['relation', 'Связь'], ['progress', 'Прогресс'],
];
/** name of the icon in components/icons.jsx */
export const typeIcon = (t) => (t === 'title' || PROP_TYPES.some((p) => p[0] === t) ? t : 'text');

export const VIEW_TYPES = [['table', 'Таблица'], ['board', 'Доска'], ['gallery', 'Галерея'], ['list', 'Список'], ['calendar', 'Календарь'],
  ['chart', 'Диаграмма'], ['timeline', 'Лента времени'], ['year', 'Год'], ['pulse', 'Пульс'], ['poster', 'Афиша']];
export const SKINS = [['', 'Обычная'], ['ledger', 'Гроссбух'], ['heat', 'Тепло'], ['plates', 'Плашки'], ['air', 'Воздух'], ['terminal', 'Терминал']];

/** Everything a view of this type needs, filled in from the columns the base already has. */
export function viewDefaults(type, schema) {
  const by = (...t) => schema.find((p) => t.includes(p.type))?.id;
  const dates = schema.filter((p) => p.type === 'date').map((p) => p.id);
  if (type === 'board') return { groupBy: by('select') };
  if (type === 'calendar') return { dateProp: dates[0] };
  if (type === 'year') return { dateProp: dates[0], y: by('number') || '' };
  if (type === 'timeline') return { dateProp: dates[0], endProp: dates[1] || '' };
  if (type === 'chart') { const x = by('select', 'multi_select') || dates[0] || by('checkbox') || 'title'; return { chart: x === dates[0] ? 'line' : 'bar', x, y: by('number') || '', agg: 'sum' }; }
  return {};
}

const wallDay = (v) => (typeof v !== 'string' || !v ? null : v.length > 10 ? wallYmd(toWall(instant(v))) : v);
export const dayOf = (row, id) => wallDay(row.props?.[id]);
const NONE = 'Без значения';
/** rows → [{ key, value, n }]. Dates are grouped by month and stay in order with the empty months in between; a chosen option keeps its place in the list. */
export function aggregate(rows, schema, { x, y, agg = 'sum' }) {
  const px = schema.find((p) => p.id === x) || schema.find((p) => p.type === 'title'), py = schema.find((p) => p.id === y && ['number', 'progress'].includes(p.type));
  const num = (r) => { const v = r.props?.[py.id]; if (py.type === 'progress') return v?.total ? (v.done / v.total) * 100 : null; return v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v); };
  const groups = new Map();
  const put = (k, v) => { const g = groups.get(k) || { key: k, sum: 0, n: 0, seen: 0 }; g.n++; if (v != null) { g.sum += v; g.seen++; } groups.set(k, g); };
  for (const r of rows) {
    const v = py ? num(r) : 1, raw = valueOf(r, px);
    const keys = px.type === 'date' ? [wallDay(raw)?.slice(0, 7)] : px.type === 'checkbox' ? [raw ? 'Да' : 'Нет'] : Array.isArray(raw) ? raw.filter((k) => typeof k === 'string') : [raw == null || raw === '' ? null : String(raw)];
    for (const k of keys.length ? keys : [null]) put(k || NONE, v);
  }
  let out = [...groups.values()].map((g) => ({ key: g.key, n: g.n, value: !py ? g.n : agg === 'avg' ? (g.seen ? g.sum / g.seen : 0) : agg === 'count' ? g.n : g.sum }));
  if (px.type === 'date') {
    out = out.filter((g) => g.key !== NONE).sort((a, b) => a.key.localeCompare(b.key));
    if (out.length > 1) { const full = []; let [yy, mm] = out[0].key.split('-').map(Number); const last = out.at(-1).key, have = new Map(out.map((g) => [g.key, g])); for (let i = 0; i < 240; i++) { const k = `${yy}-${String(mm).padStart(2, '0')}`; full.push(have.get(k) || { key: k, n: 0, value: 0 }); if (k === last) break; if (++mm > 12) { mm = 1; yy++; } } out = full; }
  } else if (px.options) {
    const at = new Map(px.options.map((o, i) => [o.name, i])); out.forEach((g) => { g.slot = at.get(g.key); }); out.sort((a, b) => (a.slot ?? 999) - (b.slot ?? 999));
  } else out.sort((a, b) => b.value - a.value);
  return { items: out, x: px, y: py };
}
/** At most `max` groups: the smallest are folded into «Другое», nobody else changes colour. */
export function fold(items, max = 8) {
  if (items.length <= max) return items;
  const keep = new Set([...items].sort((a, b) => b.value - a.value).slice(0, max - 1)), rest = items.filter((i) => !keep.has(i));
  return [...items.filter((i) => keep.has(i)), { key: 'Другое', value: rest.reduce((s, i) => s + i.value, 0), n: rest.reduce((s, i) => s + i.n, 0), other: true }];
}

// Default values for a new row created inside a filtered view / board column
export function defaultsFor(view, extra, schema, group) {
  const props = {};
  for (const f of view?.filter || []) {
    if (f.op === 'is') props[f.prop] = f.value;
    if (f.op === 'checked') props[f.prop] = true;
    if (f.op === 'next_days') props[f.prop] = todayStr();
  }
  if (extra?.filterProp && extra.filterValue) {
    const p = schema.find((s) => s.id === extra.filterProp);
    if (p) props[p.id] = p.type === 'multi_select' || p.type === 'relation' ? [extra.filterValue] : extra.filterValue;
  }
  if (group) Object.assign(props, group);
  return props;
}
