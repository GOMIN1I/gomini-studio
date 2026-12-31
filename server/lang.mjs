// The server speaks through the interface, so it needs words only for what it writes into a base itself: starter content and default names.
import { readFileSync } from 'node:fs';

const LANGS = ['en', 'ru', 'uk', 'es', 'de', 'fr', 'zh', 'ja'];
export const CURRENCY = { en: '$', ru: '₽', uk: '₴', es: '€', de: '€', fr: '€', zh: '¥', ja: '¥' };
const file = (l) => JSON.parse(readFileSync(new URL(`../web/src/lang/${l}.json`, import.meta.url), 'utf8'));
const cache = {};
const pick = (s) => { const l = String(s || '').slice(0, 2).toLowerCase(); return LANGS.includes(l) ? l : null; };
/** the language of this computer, English when it is none of ours */
export const systemLang = () => pick(process.env.GOMINI_LANG) || pick(process.env.LC_ALL) || pick(process.env.LANG) || pick(Intl.DateTimeFormat().resolvedOptions().locale) || 'en';
export const words = (lang) => (s) => (lang === 'ru' ? s : (cache[lang] ??= file(lang))[s] ?? s);
const same = file('words');
/** is `v` the starter word `key`, whatever language the bases were filled in? */
export const isWord = (key, v) => v === key || !!same[key]?.includes(v);
