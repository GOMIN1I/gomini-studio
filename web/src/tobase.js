/* Turns whatever is already written (a table, a list, a checklist, "Name — value" lines) into a real database. */
import { api } from './api.js';
import { COLORS } from './util.js';

export const plain = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x.type === 'link' ? plain(x.content) : x.type === 'tableCell' ? plain(x.content) : x.text || '')).join('') : c?.type === 'tableCell' ? plain(c.content) : '');
const uid = () => Math.random().toString(36).slice(2, 8);
const MON = { янв: 1, фев: 2, мар: 3, апр: 4, мая: 5, май: 5, июн: 6, июл: 7, авг: 8, сен: 9, окт: 10, ноя: 11, дек: 12 };
const ymd = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === Number(d) ? t.toISOString().slice(0, 10) : null; };
export function readDate(v) {
  let m;
  if ((m = v.match(/^(\d{4})-(\d\d?)-(\d\d?)$/))) return ymd(+m[1], +m[2], +m[3]);
  if ((m = v.match(/^(\d\d?)[./](\d\d?)[./](\d{4}|\d\d)$/))) return ymd(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  if ((m = v.toLowerCase().match(/^(\d\d?)\s+([а-я]{3})[а-я]*\.?(?:\s+(\d{4}))?$/)) && MON[m[2]]) return ymd(m[3] ? +m[3] : new Date().getFullYear(), MON[m[2]], +m[1]);
  return null;
}
const MONEY = /[₽$€£₸֏]|руб/i;
export function readNumber(v) { const t = v.replace(/[\s\u00a0\u202f']/g, '').replace(/(₽|\$|€|£|₸|֏|руб\.?|р\.?|%)$/i, '').replace(/^[$€£]/, '').replace('−', '-'); if (!/^[+-]?\d+([.,]\d+)?$/.test(t) && !/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return null; return Number(/,\d{3}(,|\.|$)/.test(t) && !/^[+-]?0,/.test(t) && /(,\d{3}){2,}|\./.test(t) ? t.replace(/,/g, '') : t.replace(',', '.')); }
const YES = /^(да|yes|true|✓|✔|☑|x|\+)$/i, NO = /^(нет|no|false|☐|-|—)$/i;

/** One column of strings → a property and its values. */
export function guess(name, cells, id = uid()) {
  const v = cells.map((c) => c.trim()), full = v.filter(Boolean), every = (f) => full.length > 0 && full.every(f), base = { id, name: name.trim() || 'Поле' };
  if (every((x) => YES.test(x) || NO.test(x)) && full.some((x) => YES.test(x))) return [{ ...base, type: 'checkbox' }, v.map((x) => YES.test(x))];
  if (every((x) => readNumber(x) != null)) return [{ ...base, type: 'number', format: full.some((x) => MONEY.test(x)) ? 'money' : full.every((x) => /%$/.test(x)) ? 'percent' : 'int' }, v.map((x) => (x ? readNumber(x) : null))];
  if (every((x) => readDate(x))) return [{ ...base, type: 'date' }, v.map((x) => (x ? readDate(x) : null))];
  if (every((x) => /^https?:\/\/\S+$/.test(x))) return [{ ...base, type: 'url' }, v.map((x) => x || null)];
  const kinds = [...new Set(full)];
  if (full.length >= 3 && kinds.length <= 12 && kinds.length < full.length && kinds.every((x) => x.length <= 32)) return [{ ...base, type: 'select', options: kinds.map((n, i) => ({ id: uid(), name: n, color: COLORS[(i * 4 + 5) % COLORS.length] })) }, v.map((x) => x || null)];
  return [{ ...base, type: 'text' }, v.map((x) => x || null)];
}
/** the name a column gets when nobody named it */
const nth = (n) => `Поле ${n}`, NTH = new RegExp(`^${nth('\\d+')}$`);
const LIST = ['bulletListItem', 'numberedListItem', 'checkListItem', 'toggleListItem'];
const flat = (blocks) => blocks.flatMap((b) => [b, ...flat(b.children || [])]);
/** blocks → { names, rows } of strings, or null when there is nothing to build from */
export function readBlocks(blocks) {
  const table = blocks.find((b) => b.type === 'table');
  if (table) {
    const rows = (table.content?.rows || []).map((r) => r.cells.map((c) => plain(c).trim())).filter((r) => r.some(Boolean));
    if (rows.length < 2) return null;
    const w = Math.max(...rows.map((r) => r.length)), at = (r) => Array.from({ length: w }, (_, i) => r[i] || '');
    return { names: at(rows[0]), rows: rows.slice(1).map(at) };
  }
  const items = flat(blocks).filter((b) => (LIST.includes(b.type) || b.type === 'paragraph') && plain(b.content).trim()); if (!items.length) return null;
  const text = items.map((b) => plain(b.content).trim()), checks = items.some((b) => b.type === 'checkListItem');
  let names = ['Название'], rows = text.map((t) => [t]);
  for (const sep of [/\t+/, /\s*[|;]\s*/, /\s+[—–-]\s+/, /:\s+/, /,\s+/]) { const cut = text.map((t) => t.split(sep)), n = Math.max(...cut.map((c) => c.length)); if (n > 1 && n < 9 && cut.filter((c) => c.length === n).length >= Math.max(2, text.length * 0.7)) { rows = cut.map((c) => Array.from({ length: n }, (_, i) => (c[i] || '').trim())); names = ['Название', ...Array.from({ length: n - 1 }, (_, i) => nth(i + 1))]; break; } }
  if (checks) { names.push('Готово'); rows = rows.map((r, i) => [...r, items[i].props?.checked ? 'yes' : 'no']); }
  return { names, rows, checks };
}
export function plan(blocks) {
  const t = readBlocks(blocks); if (!t) return null;
  const cols = t.names.map((n, i) => (i ? guess(n, t.rows.map((r) => r[i]), `c${i}`) : null)); // with every box empty a checklist still has to stay one
  if (t.checks) cols[cols.length - 1] = [{ id: 'done', name: 'Готово', type: 'checkbox' }, t.rows.map((r) => r.at(-1) === 'yes')];
  // unnamed columns are called after what is in them
  const word = { number: 'Число', date: 'Дата', select: 'Метка', url: 'Ссылка', checkbox: 'Готово', text: 'Описание' }; cols.forEach((c) => { if (c && NTH.test(c[0].name)) c[0].name = c[0].format === 'money' ? 'Сумма' : word[c[0].type]; });
  const schema = [{ id: 'title', name: t.names[0] || 'Название', type: 'title' }, ...cols.slice(1).map((c) => c[0])];
  return { schema, rows: t.rows.map((r, i) => ({ title: r[0], props: Object.fromEntries(cols.slice(1).map(([p, v]) => [p.id, v[i]]).filter(([, v]) => v != null)) })) };
}
export async function makeBase({ schema, rows, title, icon = '🗂️', views, parent_id = null, props }) {
  const d = await api.create({ kind: 'database', parent_id, title, icon, props, schema, views: views || [{ id: 'table', name: 'Таблица', type: 'table' }] });
  for (const r of rows) await api.create({ db_id: d.id, title: r.title, icon: r.icon, props: r.props });
  return d.id;
}
