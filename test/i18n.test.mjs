import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLine } from '../web/src/capture.js';
import { startLang, plural, dayMonth, isWord } from '../web/src/i18n.js';
import { toEnglish } from '../web/src/lang-parse.js';

const LANGS = ['en', 'uk', 'es', 'de', 'fr', 'zh', 'ja'];
const dict = Object.fromEntries(LANGS.map((l) => [l, JSON.parse(readFileSync(new URL(`../web/src/lang/${l}.json`, import.meta.url), 'utf8'))]));
const holes = (s) => (s.match(/\{\d\}/g) || []).sort().join();

test('every language has every string, with the same placeholders', () => {
  const keys = Object.keys(dict.en);
  assert.ok(keys.length > 1200);
  for (const l of LANGS) {
    assert.deepEqual(Object.keys(dict[l]), keys, l);
    for (const k of keys) { assert.ok(dict[l][k].trim(), `${l}: ${k}`); assert.equal(holes(dict[l][k]), holes(k), `${l}: ${k}`); }
  }
  for (const l of LANGS.filter((x) => x !== 'uk')) for (const k of keys) assert.ok(!/[А-Яа-яЁё]/.test(dict[l][k]), `Russian left in ${l}: ${dict[l][k]}`);
});

const now = new Date('2026-12-30T10:20:00Z'); // Wednesday
const CASES = {
  en: [['Call with Anna tomorrow at 3 pm', 'event', 'Call with Anna', '2026-12-31T15:00'], ['Dinner on Friday from 6 pm to 8 pm', 'event', 'Dinner', '2027-01-01T18:00', '2027-01-01T20:00'], ['Coffee $4', 'expense', 'Coffee', 4], ['Dentist on January 5 at 9:30 am', 'event', 'Dentist', '2027-01-05T09:30'], ['Hand in the report in 2 days', 'task', 'Hand in the report', '2027-01-01'], ['Laptop $1,200', 'expense', 'Laptop', 1200]],
  uk: [['Завтра о 15 дзвінок з Анею', 'event', 'Дзвінок з Анею', '2026-12-31T15:00'], ['У п’ятницю з 10 до 12 зйомка', 'event', 'Зйомка', '2027-01-01T10:00', '2027-01-01T12:00'], ['Кава 90 ₴', 'expense', 'Кава', 90], ['Через 2 дні здати звіт', 'task', 'Здати звіт', '2027-01-01'], ['Завтра о 9 ранку лікар', 'event', 'Лікар', '2026-12-31T09:00']],
  es: [['Mañana a las 15 llamada con Ana', 'event', 'Llamada con Ana', '2026-12-31T15:00'], ['El viernes de 10 a 12 rodaje', 'event', 'Rodaje', '2027-01-01T10:00', '2027-01-01T12:00'], ['Café 3 €', 'expense', 'Café', 3], ['En 2 días entregar el informe', 'task', 'Entregar el informe', '2027-01-01'], ['Cena mañana a las 8 de la tarde', 'event', 'Cena', '2026-12-31T20:00']],
  de: [['Morgen um 15 Uhr Call mit Anna', 'event', 'Call mit Anna', '2026-12-31T15:00'], ['Freitag von 10 bis 12 Uhr Dreh', 'event', 'Dreh', '2027-01-01T10:00', '2027-01-01T12:00'], ['Kaffee 4 €', 'expense', 'Kaffee', 4], ['In 2 Tagen Bericht abgeben', 'task', 'Bericht abgeben', '2027-01-01'], ['Am 5. Januar Zahnarzt', 'task', 'Zahnarzt', '2027-01-05']],
  fr: [['Demain à 15h appel avec Anna', 'event', 'Appel avec Anna', '2026-12-31T15:00'], ['Vendredi de 10h à 12h tournage', 'event', 'Tournage', '2027-01-01T10:00', '2027-01-01T12:00'], ['Café 3 €', 'expense', 'Café', 3], ['Dans 2 jours rendre le rapport', 'task', 'Rendre le rapport', '2027-01-01'], ['Le 5 janvier à 18h30 cinéma', 'event', 'Cinéma', '2027-01-05T18:30']],
  zh: [['明天15点和小安通话', 'event', '和小安通话', '2026-12-31T15:00'], ['周五10点到12点拍摄', 'event', '拍摄', '2027-01-01T10:00', '2027-01-01T12:00'], ['咖啡 25 ¥', 'expense', '咖啡', 25], ['2天后交报告', 'task', '交报告', '2027-01-01'], ['1月5日下午3点半看牙', 'event', '看牙', '2027-01-05T15:30']],
  ja: [['明日15時 アンナと通話', 'event', 'アンナと通話', '2026-12-31T15:00'], ['金曜10時から12時 撮影', 'event', '撮影', '2027-01-01T10:00', '2027-01-01T12:00'], ['コーヒー 450円', 'expense', 'コーヒー', 450], ['2日後 レポート提出', 'task', 'レポート提出', '2027-01-01'], ['1月5日午後3時半に歯医者', 'event', '歯医者', '2027-01-05T15:30']],
};
for (const [l, cases] of Object.entries(CASES)) test(`the Line understands ${l}`, async () => {
  await startLang(l);
  for (const [text, kind, title, a, b] of cases) {
    const x = parseLine(text, now), why = `${text} → ${toEnglish(text, l)}`;
    assert.equal(x.kind, kind, why); assert.equal(x.title, title, why);
    if (typeof a === 'number') assert.equal(x.amount, a, why); else assert.equal(kind === 'event' ? x.start : x.date, a, why);
    if (b) assert.equal(x.end, b, why);
  }
  await startLang('ru');
});
test('the examples shown in the app are understood in every language', async () => {
  const ex = { 'Завтра в 15 созвон с Аней': 'event', 'В пятницу с 10 до 12 съёмка': 'event', 'Кофе 350 ₽': 'expense', 'Идея: снять день без телефона': 'idea', 'Через 2 дня сдать отчёт': 'task', 'Завтра в 15 созвон с командой': 'event' };
  const long = 'Завтра в 9 утра врач\nв пятницу с 18 до 20 ужин с Леной\nтакси 400 ₽\nидея: подкаст о переездах';
  for (const l of LANGS) {
    await startLang(l);
    for (const [k, kind] of Object.entries(ex)) { const x = parseLine(dict[l][k], now); assert.equal(x.kind, kind, `${l}: ${dict[l][k]}`); if (/Через|завтра/i.test(k)) assert.ok(x.date, dict[l][k]); }
    assert.deepEqual(dict[l][long].split('\n').map((t) => parseLine(t, now).kind), ['event', 'event', 'expense', 'idea'], l);
  }
  await startLang('ru');
});
test('plurals and dates follow the language', async () => {
  assert.equal(plural(3, 'день', 'дня', 'дней'), 'дня'); assert.equal(plural(11, 'день', 'дня', 'дней'), 'дней');
  await startLang('en'); assert.equal(plural(1, 'day', 'days', 'days'), 'day'); assert.equal(dayMonth(5, 0), 'January 5');
  await startLang('ja'); assert.equal(dayMonth(5, 0), '1月5日');
  await startLang('ru'); assert.equal(dayMonth(5, 0), '5 января');
  assert.ok(isWord('Расход', 'Расход'));
});
