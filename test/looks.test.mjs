import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The browser modules import font CSS and touch window at load: give them just enough to start.
registerHooks({ resolve: (s, c, n) => (s.startsWith('@fontsource') ? { url: 'data:text/javascript,', shortCircuit: true } : n(s, c)) });
const nop = () => {}, el = { style: {}, dataset: {}, addEventListener: nop, setAttribute: nop };
Object.assign(globalThis, { window: globalThis, document: { ...el, documentElement: el, querySelector: () => null, visibilityState: 'visible' }, location: { hash: '#/p/home' }, localStorage: { getItem: () => null, setItem: nop }, addEventListener: nop, matchMedia: () => ({ matches: false, addEventListener: nop }) });
const { plan, readDate, readNumber, guess } = await import('../web/src/tobase.js');
const { aggregate, fold, viewDefaults } = await import('../web/src/components/db/logic.js');
const { lookCss, hex, contrast, inkOn, hsvToHex, hexToHsv, ACCENTS } = await import('../web/src/pagestyle.js');
const { taskPlan } = await import('../web/src/notify.js');
const text = (t) => [{ type: 'text', text: t, styles: {} }], li = (t, type = 'bulletListItem', props = {}) => ({ type, props, content: text(t), children: [] });

test('numbers and dates as people write them', () => {
  for (const [s, n] of [['1 200 ₽', 1200], ['640,50 ₽', 640.5], ['1,234,567', 1234567], ['0,125', 0.125], ['12%', 12], ['−5', -5], ['$19.99', 19.99], ['3,5', 3.5], ['1,250.50', 1250.5]]) assert.equal(readNumber(s), n, s);
  for (const s of ['12 кг', 'abc', '1-2', '']) assert.equal(readNumber(s), null, s);
  assert.equal(readDate('12.03.2026'), '2026-03-12'); assert.equal(readDate('5 мая 2026'), '2026-05-05'); assert.equal(readDate('31.02.2026'), null); assert.equal(readDate('12'), null);
});
test('a table, a list and a checklist become a base', () => {
  const t = plan([{ type: 'table', content: { rows: [['Имя', 'Сумма', 'Оплачено'], ['Анна', '5 000 ₽', 'да'], ['Олег', '700 ₽', 'нет']].map((r) => ({ cells: r.map(text) })) } }]);
  assert.deepEqual(t.schema.map((p) => [p.name, p.type]), [['Имя', 'title'], ['Сумма', 'number'], ['Оплачено', 'checkbox']]); assert.deepEqual(t.rows[0], { title: 'Анна', props: { c1: 5000, c2: true } });
  const c = plan([li('Купить свет', 'checkListItem', { checked: true }), li('Снять тизер', 'checkListItem')]); assert.equal(c.schema.at(-1).type, 'checkbox'); assert.deepEqual(c.rows.map((r) => r.props.done), [true, false]);
  assert.equal(plan([li('не начато', 'checkListItem')]).schema.at(-1).type, 'checkbox', 'nothing ticked is still a checklist');
  assert.equal(plan([{ type: 'paragraph', content: [], children: [] }]), null);
  assert.equal(guess('Группа', ['а', 'б', 'а', 'а'])[0].type, 'select');
});
test('grouping for diagrams', () => {
  const schema = [{ id: 'title', type: 'title', name: 'Т' }, { id: 'k', type: 'select', options: [{ name: 'Б' }, { name: 'А' }] }, { id: 'n', type: 'number' }, { id: 'd', type: 'date' }], row = (k, n, d) => ({ title: k, props: { k, n, d } });
  const rows = [row('А', 5, '2026-01-10'), row('Б', 2, '2026-03-02'), row('А', null, '2026-03-05')];
  const s = aggregate(rows, schema, { x: 'k', y: 'n', agg: 'sum' }).items; assert.deepEqual(s.map((i) => [i.key, i.value, i.slot]), [['Б', 2, 0], ['А', 5, 1]], 'order and colour follow the option list');
  assert.equal(aggregate(rows, schema, { x: 'k', y: 'n', agg: 'avg' }).items[1].value, 5, 'an empty cell is not a zero');
  assert.deepEqual(aggregate(rows, schema, { x: 'd' }).items.map((i) => [i.key, i.value]), [['2026-01', 1], ['2026-02', 0], ['2026-03', 2]]);
  const f = fold(Array.from({ length: 12 }, (_, i) => ({ key: `${i}`, value: i, n: 1 }))); assert.equal(f.length, 8); assert.equal(f.reduce((a, i) => a + i.value, 0), 66); assert.equal(f.at(-1).key, 'Другое');
  assert.deepEqual(viewDefaults('timeline', schema), { dateProp: 'd', endProp: '' });
});
test('a page look from a stranger cannot carry CSS', () => {
  const bad = lookCss({ accent: 'red;background:url(//x)', paper: '#fff', ink: 'url(x)', font: 'x"; }', head: '__proto__' }, false); assert.deepEqual(bad.vars, {}); assert.equal(bad.tone, null);
  assert.equal(hex('#ABCDEF'), '#abcdef'); assert.equal(lookCss({ paper: '#ffffff' }, false).tone, 'light'); assert.equal(lookCss({ paper: '#000000' }, true).tone, 'dark');
  for (const a of ACCENTS) assert.ok(contrast(a, inkOn(a)) >= 4.5, a);
  for (const h of ['#b8213f', '#000000', '#ffffff', '#3563e9']) assert.equal(hsvToHex(...hexToHsv(h)), h);
});
test('tasks of a day come as one notification', () => {
  const now = Date.parse('2026-12-30T00:00:00Z'), p = { on: true, tasks: true, tasksAt: 600 }, rows = [{ title: 'А', props: { date: '2027-01-02' } }, { title: 'Б', props: { date: '2027-01-02' } }, { title: 'В', props: { date: '2027-01-02', done: true } }, { title: 'Г', props: { date: '2020-01-01' } }];
  const [n, ...rest] = taskPlan(rows, p, now); assert.equal(rest.length, 0); assert.equal(n.title, 'На сегодня: 2 задачи'); assert.equal(n.body, 'А, Б'); assert.deepEqual(taskPlan(rows, { ...p, tasks: false }, now), []);
});
