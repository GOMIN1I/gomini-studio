/* Eight languages. The source text is Russian; at build time vite.i18n.mjs wraps every known string in __t(),
   and the dictionaries in web/src/lang turn it into the language of the person. Without a build (tests) the source text stays.
   Two different things live here:
   - lang      the language of the interface, changes any time in Settings;
   - seedLang  the language in which the starter bases were filled. It never changes, because column values are the person's data. */
export const LANGS = [['en', 'English'], ['ru', 'Русский'], ['uk', 'Українська'], ['es', 'Español'], ['de', 'Deutsch'], ['fr', 'Français'], ['zh', '简体中文'], ['ja', '日本語']];
const LOCALE = { en: 'en-US', ru: 'ru-RU', uk: 'uk-UA', es: 'es-ES', de: 'de-DE', fr: 'fr-FR', zh: 'zh-CN', ja: 'ja-JP' };
const FILES = import.meta.env ? import.meta.glob('./lang/*.json', { import: 'default' }) : {};
let lang = 'ru', seed = 'ru', dict = {}, seedDict = {}, words = {};

export const known = (l) => LANGS.some(([k]) => k === l);
export function systemLang(list = [globalThis.GOMINI_NATIVE?.lang, ...(globalThis.navigator?.languages || [])]) {
  for (const l of list.filter(Boolean)) { const k = String(l).slice(0, 2).toLowerCase(); if (known(k)) return k; }
  return 'en';
}
const load = async (l) => (l === 'ru' ? {} : FILES[`./lang/${l}.json`]?.() ?? {});
export async function startLang(next, seedNext) {
  lang = known(next) ? next : 'en'; seed = known(seedNext) ? seedNext : 'ru';
  [dict, seedDict, words] = await Promise.all([load(lang), load(seed), FILES['./lang/words.json']?.() ?? {}]);
  if (globalThis.document) document.documentElement.lang = lang;
}
export const getLang = () => lang;
export const locale = () => LOCALE[lang];
const fill = (s, a) => (a.length ? s.replace(/\{(\d+)\}/g, (_, i) => a[i] ?? '') : s);
/** The choice lives in the settings of the studio and is remembered here for the first paint; words are read once, so the page starts over. */
export async function setLang(l) {
  localStorage.setItem('gomini.lang', l);
  await fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lang: l }) });
  location.reload();
}
/** interface text */
export const __t = (key, ...a) => fill(dict[key] ?? key, a);
/** text that comes from a server or a base at run time */
export const tr = (s) => {
  if (typeof s !== 'string' || dict[s]) return dict[s] || s;
  const m = s.match(/^(Неверное поле: )(.+)$/) || s.match(/^(Облако ответило ошибкой \()(.+)\)$/); // the only two that carry a detail
  return m ? fill(dict[m[1] + '{0}' + (m[1].endsWith('(') ? ')' : '')] ?? s, [m[2]]) : s;
};
/** a value the starter bases know: written in their language, not in the language of the interface */
export const seedWord = (key) => seedDict[key] ?? key;
/** is this value the starter word `key`, in any language? */
export const isWord = (key, v) => v === key || !!words[key]?.includes(v);
/** Column names people give to a deadline and to "done", in all eight languages: the calendar finds its layers by them. The widget has the same two in Swift. */
export const DUE = /дедлайн|когда|коли|публикац|публікац|deadline|\bdue\b|\bwhen\b|publish|fecha límite|cuándo|publicación|frist|fällig|wann|veröffentlich|échéance|quand|publication|截止|时间|发布日期|締め切り|締切|いつ|公開日/i;
export const FINISHED = /готов|выполн|викон|\bdone\b|complete|finished|listo|hecho|fertig|erledigt|terminé|\bfait\b|完成|完了/i;
/** marks a string that is data: the build leaves it alone */
export const keep = (s) => s;

export const plural = (n, one, few, many) => ({ one, few, many }[new Intl.PluralRules(LOCALE[lang]).select(n)] ?? (lang === 'ru' || lang === 'uk' ? many : few));
export const cap = (s) => (s ? s[0].toLocaleUpperCase(LOCALE[lang]) + s.slice(1) : s);
const utc = (o) => new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'UTC', ...o });
const bare = (s) => s.replace(/\.$/, '');
export const months = (style = 'long') => Array.from({ length: 12 }, (_, m) => (style === 'long' ? cap : bare)(utc({ month: style }).format(Date.UTC(2023, m, 15))));
/** Monday first */
export const weekdays = (style = 'short') => Array.from({ length: 7 }, (_, d) => bare(utc({ weekday: style }).format(Date.UTC(2024, 0, 1 + d))));
/** "31 December" / "31 дек" / "12月31日" */
export const dayMonth = (d, m0, style = 'long') => utc({ day: 'numeric', month: style }).format(Date.UTC(2024, m0, d)).replace(/\.$/, '');
export const monthYear = (y, m0) => cap(utc({ month: 'long', year: 'numeric' }).format(Date.UTC(y, m0, 15)).replace(/ г\.| р\./, ''));
