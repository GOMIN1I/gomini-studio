import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, parseText } from '../web/src/capture.js';
import { blocksToMarkdown, markdownToBlocks, plainText } from '../shared/markdown.mjs';

const now = new Date('2026-12-30T10:20:00Z'); // wall clock: Wednesday, 10:20
const p = (s) => parseLine(s, now);
const is = (s, want) => { const got = p(s); for (const [k, v] of Object.entries(want)) assert.equal(got[k], v, `${s} → ${k}`); };

test('events', () => {
  is('Завтра в 15 созвон с Аней', { kind: 'event', title: 'Созвон с Аней', start: '2026-12-31T15:00', end: '2026-12-31T16:00' });
  is('в пятницу с 10 до 12 съёмка', { kind: 'event', title: 'Съёмка', start: '2027-01-01T10:00', end: '2027-01-01T12:00' });
  is('врач в 9 утра', { kind: 'event', title: 'Врач', start: '2026-12-31T09:00' }); // 9:00 has passed today
  is('ужин сегодня в 7 вечера на 2 часа', { title: 'Ужин', start: '2026-12-30T19:00', end: '2026-12-30T21:00' });
  is('5 января в 18:30 кино', { title: 'Кино', start: '2027-01-05T18:30' });
  is('сегодня с 23 до 1 эфир', { start: '2026-12-30T23:00', end: '2026-12-31T01:00' });
  is('Tomorrow at 3 pm call Anna', { kind: 'event', title: 'Call Anna', start: '2026-12-31T15:00' });
});
test('tasks', () => {
  is('купить корм', { kind: 'task', title: 'Купить корм', date: null });
  is('послезавтра сдать отчёт', { kind: 'task', title: 'Сдать отчёт', date: '2027-01-01' });
  is('через 2 недели проверить визу', { title: 'Проверить визу', date: '2027-01-13' });
  is('в среду отправить письмо', { date: '2027-01-06', title: 'Отправить письмо' });
  is('Созвониться в 2 раза чаще', { kind: 'event' }); // known limit: shown in the preview before saving
});
test('money, ideas, pages', () => {
  is('кофе 350 ₽', { kind: 'expense', title: 'Кофе', amount: 350, date: '2026-12-30' });
  is('получил 12 500,50 руб за монтаж', { kind: 'income', amount: 12500.5 });
  is('вчерашнее такси 400 рублей', { kind: 'expense', amount: 400 });
  is('вчера такси 1200 ₽', { kind: 'expense', title: 'Такси', date: '2026-12-29' });
  is('Идея: подкаст в 5 утра', { kind: 'idea', title: 'Подкаст в 5 утра' });
  is('заметка: рецепт борща', { kind: 'page', title: 'Рецепт борща' });
});
test('Saidright markdown: checklists and tables', () => {
  assert.deepEqual(parseText('## План\n- [ ] завтра в 12 демо\n- [x] письмо\n1. макет', now).map((x) => [x.kind, x.title]), [['event', 'Демо'], ['task', 'Письмо'], ['task', 'Макет']]);
  const t = parseText('| Дело | Когда |\n| --- | --- |\n| Врач | завтра в 9:00 |\n| Кино | 5 января |', now);
  assert.deepEqual(t.map((x) => [x.title, x.start || x.date]), [['Врач', '2026-12-31T09:00'], ['Кино', '2027-01-05']]);
});
test('markdown tables survive a round trip and can be indexed', () => {
  const md = '| A | B |\n| --- | --- |\n| 1 | **x \\| y** |';
  const blocks = markdownToBlocks(md);
  assert.equal(blocks[0].type, 'table');
  assert.equal(blocksToMarkdown(blocks), md);
  assert.match(plainText(blocks), /A B 1/);
});
