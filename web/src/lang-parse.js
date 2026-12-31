/* The Line understands English and Russian by itself (capture.js). For the other languages this turns the words of a date,
   a time and a sum into their English twins first; everything else in the line stays as the person wrote it. */
const EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const WD = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const w = (s) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`, 'giu');
/** a preposition right before a number */
const pre = (s) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})\\s+(?=\\d)`, 'giu');
const list = (names, to, wrap = (x) => x) => names.map((n, i) => [w(wrap(n)), ` ${to[i]} `]);
const p2 = (n) => String(n).padStart(2, '0');
const clock = (h, m, part) => { h = Number(h); if (part === 'pm' && h < 12) h += 12; if (part === 'am' && h === 12) h = 0; return `${p2(h)}:${p2(m || 0)}`; };
const UNIT = '(?:day|days|week|weeks|hour|hours|minutes)';

const en = [
  [/(?<![\p{L}\d])(?:from\s+)?(\d{1,2})(?::(\d\d))?\s*(am|pm)?\s*(?:to|-|–)\s*(\d{1,2})(?::(\d\d))?\s*(am|pm)(?!\p{L})/giu, (_, a, am, ap, b, bm, bp) => ` from ${clock(a, am, (ap || bp).toLowerCase())} to ${clock(b, bm, bp.toLowerCase())} `],
  [/(?<![\p{L}\d])(?:at\s+)?(\d{1,2})(?::(\d\d))?\s*(am|pm)(?!\p{L})/giu, (_, h, m, p) => ` at ${clock(h, m, p.toLowerCase())} `],
  [/(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})(?:st|nd|rd|th)?(?![\d:])/giu, '$2 $1'],
  [new RegExp(`(?<!\\p{L})on\\s+(?=\\d{1,2}\\s+(?:${EN.join('|')}))`, 'giu'), ' '],
];
const RULES = {
  uk: [
    [w('післязавтра'), ' day after tomorrow '], [w('сьогодні'), ' today '], [w('позавчора'), ' позавчера '], [w('вчора|учора'), ' yesterday '],
    ...list(['понеділ(?:ок|ка)', 'вівтор(?:ок|ка)', 'серед[ау]', 'четвер', 'п[’\'ʼ]?ятниц[яю]', 'субот[ау]', 'неділ[яю]'], WD, (n) => `(?:[ув]\\s+)?${n}`),
    ...list(['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'], EN),
    [w('через\\s+(\\d+)?\\s*(?:день|дні|днів)'), ' in $1 days '], [w('через\\s+(\\d+)?\\s*(?:тиждень|тижні|тижнів)'), ' in $1 weeks '],
    [w('ранку'), 'утра'], [w('вечора'), 'вечера'], [w('ночі'), 'ночи'], [pre('з'), ' from '], [pre('(?:о|об)'), ' at '], [w('опівдні'), ' at noon '],
    [w('на\\s+(\\d+)?\\s*(?:годину|години|годин)'), ' for $1 hours '], [w('на\\s+(\\d+)\\s*(?:хв|хвилин[иу]?)'), ' for $1 minutes '],
    [w('грн|гривень|гривні'), '₴'], [w('отримав|отримала|дохід|заробив|заробила'), ' income '], [w('витратив|витратила|витрата'), ' expense '],
    [/^(\s*)ідея\s*:/iu, '$1idea: '], [/^(\s*)(?:нотатка|сторінка)\s*:/iu, '$1note: '],
  ],
  es: [
    [w('(?:a\\s+las?\\s+)?(\\d{1,2})(?::(\\d\\d))?\\s*de\\s+la\\s+mañana'), (_, h, m) => ` at ${clock(h, m, 'am')} `], [w('(?:a\\s+las?\\s+)?(\\d{1,2})(?::(\\d\\d))?\\s*de\\s+la\\s+(?:tarde|noche)'), (_, h, m) => ` at ${clock(h, m, 'pm')} `],
    [w('pasado\\s+mañana'), ' day after tomorrow '], [w('mañana'), ' tomorrow '], [w('hoy'), ' today '], [w('ayer'), ' yesterday '],
    ...list(['lunes', 'martes', 'mi[ée]rcoles', 'jueves', 'viernes', 's[áa]bado', 'domingo'], WD, (n) => `(?:el\\s+)?${n}`),
    ...list(['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'], EN, (n) => `de\\s+${n}`),
    [w('(?:en|dentro\\s+de)\\s+(\\d+|un)\\s+d[íi]as?'), ' in $1 days '], [w('(?:en|dentro\\s+de)\\s+(\\d+|una)\\s+semanas?'), ' in $1 weeks '],
    [w('de\\s+(\\d{1,2}(?::\\d\\d)?)\\s+a\\s+(\\d{1,2}(?::\\d\\d)?)(?:\\s*h)?'), ' from $1 to $2 '], [pre('a\\s+las?'), ' at '], [w('al\\s+mediod[íi]a'), ' at noon '],
    [w('(?:durante|por)\\s+(\\d+)\\s+horas?'), ' for $1 hours '], [w('(?:durante|por)\\s+(\\d+)\\s+minutos'), ' for $1 minutes '], [w('euros?'), '€'],
    [w('cobr[ée]|recib[íi]|gan[ée]|ingreso'), ' income '], [w('gast[ée]|gasto'), ' expense '], [/^(\s*)(?:nota|página)\s*:/iu, '$1note: '],
  ],
  de: [
    [w('übermorgen'), ' day after tomorrow '], [w('morgen'), ' tomorrow '], [w('heute'), ' today '], [w('gestern'), ' yesterday '],
    ...list(['montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag|sonnabend', 'sonntag'], WD, (n) => `(?:am\\s+)?(?:${n})`),
    ...['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'].map((n, i) => [w(`(?:am\\s+)?(\\d{1,2})\\.?\\s+${n}`), ` $1 ${EN[i]} `]),
    [w('in\\s+(\\d+|einem)\\s+tag(?:en)?'), ' in $1 days '], [w('in\\s+(\\d+|einer)\\s+wochen?'), ' in $1 weeks '],
    [w('von\\s+(\\d{1,2}(?::\\d\\d)?)(?:\\s*uhr)?\\s+bis\\s+(\\d{1,2}(?::\\d\\d)?)(?:\\s*uhr)?'), ' from $1 to $2 '], [w('(?:um\\s+)?(\\d{1,2}):(\\d\\d)\\s*uhr'), ' at $1:$2 '], [w('(?:um\\s+)?(\\d{1,2})\\s*uhr(?:\\s+(\\d\\d))?'), (_, h, m) => ` at ${clock(h, m)} `], [pre('um'), ' at '], [w('mittags'), ' at noon '],
    [w('für\\s+(\\d+)\\s+stunden?'), ' for $1 hours '], [w('für\\s+(\\d+)\\s+minuten'), ' for $1 minutes '], [w('euro'), '€'],
    [w('bekommen|erhalten|verdient|einnahme'), ' income '], [w('ausgegeben|ausgabe'), ' expense '], [/^(\s*)idee\s*:/iu, '$1idea: '], [/^(\s*)(?:notiz|seite)\s*:/iu, '$1note: '],
  ],
  fr: [
    [w('après[- ]demain'), ' day after tomorrow '], [w('demain'), ' tomorrow '], [w('aujourd[’\']hui'), ' today '], [w('hier'), ' yesterday '],
    ...list(['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'], WD),
    ...['janvier', 'f[ée]vrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'ao[ûu]t', 'septembre', 'octobre', 'novembre', 'd[ée]cembre'].map((n, i) => [w(`(?:le\\s+)?(\\d{1,2}|1er)\\s+${n}`), (_, d) => ` ${parseInt(d, 10)} ${EN[i]} `]),
    [w('dans\\s+(\\d+|un)\\s+jours?'), ' in $1 days '], [w('dans\\s+(\\d+|une)\\s+semaines?'), ' in $1 weeks '],
    [w('(?:pendant|pour)\\s+(\\d+)\\s*(?:heures?|h)'), ' for $1 hours '], [w('(?:pendant|pour)\\s+(\\d+)\\s*minutes'), ' for $1 minutes '],
    [w('de\\s+(\\d{1,2})\\s*(?:h|heures)\\s*(\\d\\d)?\\s+à\\s+(\\d{1,2})\\s*(?:h|heures)\\s*(\\d\\d)?'), (_, a, am, b, bm) => ` from ${clock(a, am)} to ${clock(b, bm)} `],
    [w('(?:à\\s+)?(\\d{1,2})\\s*(?:h|heures)\\s*(\\d\\d)?'), (_, h, m) => ` at ${clock(h, m)} `], [pre('à'), ' at '], [w('à\\s+midi'), ' at noon '], [w('euros?'), '€'],
    [w('reçu|gagné|revenu'), ' income '], [w('dépensé|dépense'), ' expense '], [/^(\s*)idée\s*:/iu, '$1idea: '], [/^(\s*)page\s*:/iu, '$1note: '],
  ],
  zh: [
    [/：/g, ':'], [/^(\s*)(?:想法|点子|灵感)\s*:?/u, '$1idea: '], [/^(\s*)(?:笔记|页面)\s*:/u, '$1note: '],
    [/大后天/g, ' in 3 days '], [/后天/g, ' day after tomorrow '], [/明天/g, ' tomorrow '], [/今天/g, ' today '], [/昨天/g, ' yesterday '],
    [/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g, (_, m, d) => ` ${d} ${EN[m - 1] || ''} `],
    [/(\d+)\s*天[后後]/g, ' in $1 days '], [/(\d+)\s*[个]?(?:周|星期)[后後]/g, ' in $1 weeks '],
    [/(?:下|这)?(?:周|星期|礼拜)([一二三四五六日天])/g, (_, d) => ` ${WD['一二三四五六日'.indexOf(d === '天' ? '日' : d)]} `],
    [/(\d+)\s*(?:个)?(?:小时|钟头)/g, ' for $1 hours '], [/(\d+)\s*分钟/g, ' for $1 minutes '],
    [/(上午|早上|下午|晚上|中午)?\s*(\d{1,2})(?:[点點](?:(\d{1,2})分?|(半))?|:(\d\d))\s*(?:到|至|-|–)\s*(\d{1,2})(?:[点點](?:(\d{1,2})分?|(半))?|:(\d\d))/g, (_, p, a, am, ah, ac, b, bm, bh, bc) => { const q = /下午|晚上/.test(p || '') ? 'pm' : ''; return ` from ${clock(a, ah ? 30 : am || ac, q)} to ${clock(b, bh ? 30 : bm || bc, q)} `.replace(/:/g, '.'); }],
    [/(上午|早上|下午|晚上|中午)?\s*(\d{1,2})(?:[点點](?:(\d{1,2})分?|(半))?|:(\d\d))/g, (_, p, h, m, half, c) => ` at ${clock(h, half ? 30 : m || c, /下午|晚上/.test(p || '') ? 'pm' : '')} `],
    [/中午/g, ' at noon '], [/(\d)\s*(?:元|块钱?|人民币)/g, '$1 ¥'], [/收入|收到|赚了?/g, ' income '], [/支出|花了/g, ' expense '],
  ],
  ja: [
    [/：/g, ':'], [/^(\s*)(?:アイデア|アイディア)\s*:?/u, '$1idea: '], [/^(\s*)(?:メモ|ページ)\s*:/u, '$1note: '],
    [/明後日に?|あさってに?/g, ' day after tomorrow '], [/明日に?|あしたに?/g, ' tomorrow '], [/今日に?|きょうに?/g, ' today '], [/昨日|きのう/g, ' yesterday '],
    [/(\d{1,2})\s*月\s*(\d{1,2})\s*日に?/g, (_, m, d) => ` ${d} ${EN[m - 1] || ''} `],
    [/(\d+)\s*日後に?/g, ' in $1 days '], [/(\d+)\s*週間後に?/g, ' in $1 weeks '],
    [/([月火水木金土日])曜日?に?/g, (_, d) => ` ${WD['月火水木金土日'.indexOf(d)]} `],
    [/(\d+)\s*時間/g, ' for $1 hours '], [/(\d+)\s*分間/g, ' for $1 minutes '],
    [/(午前|午後|夜)?\s*(\d{1,2})(?:時(?:(\d{1,2})分|(半))?|:(\d\d))\s*(?:から|-|–|〜|～)\s*(\d{1,2})(?:時(?:(\d{1,2})分|(半))?|:(\d\d))(?:まで)?(?:に)?/g, (_, p, a, am, ah, ac, b, bm, bh, bc) => { const q = /午後|夜/.test(p || '') ? 'pm' : ''; return ` from ${clock(a, ah ? 30 : am || ac, q)} to ${clock(b, bh ? 30 : bm || bc, q)} `.replace(/:/g, '.'); }],
    [/(午前|午後|朝|夜)?\s*(\d{1,2})(?:時(?:(\d{1,2})分|(半))?|:(\d\d))(?:に|から)?/g, (_, p, h, m, half, c) => ` at ${clock(h, half ? 30 : m || c, /午後|夜/.test(p || '') ? 'pm' : '')} `],
    [/正午に?/g, ' at noon '], [/(\d)\s*円/g, '$1 ¥'], [/収入|受け取った|稼いだ/g, ' income '], [/支出|使った/g, ' expense '],
  ],
};
const run = (s, rules) => rules.reduce((t, [re, to]) => t.replace(re, to), s);
/** one line in the person's language → the same line with English dates, times and sums */
export function toEnglish(line, lang) {
  const s = run(line, [...(RULES[lang] || []), ...en]).replace(new RegExp(`\\bin\\s+(?:un|una|einem|einer|une)?\\s*(?=${UNIT}\\b)`, 'giu'), 'in 1 ');
  return s.replace(/([$€£¥₴])\s*(\d[\d\s,.]*\d|\d)(?!\s*[$€£¥₴])/g, (_, c, n) => `${n.replace(/,(?=\d{3}(?!\d))/g, '')} ${c}`); // $1,200 is written before the number
}
