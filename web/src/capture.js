/* Plain words -> things in the studio. The parser is ordinary code: instant, offline, no AI needed.
   A local model (optional) only splits a messy paragraph into clean lines; dates are always resolved here,
   because small models are bad at calendar arithmetic. */
import { nowWall, wallYmd } from './tz.js';
import { getLang } from './i18n.js';
import { toEnglish } from './lang-parse.js';

const L = '(?<![\\p{L}\\p{N}])', R = '(?![\\p{L}\\p{N}])';
const rx = (s) => new RegExp(L + '(?:' + s + ')' + R, 'iu');
const DAY = 864e5;
const WEEKDAYS = [
  ['воскресенье|воскресенья|вс|sunday', 0], ['понедельник|понедельника|пн|monday', 1], ['вторник|вторника|вт|tuesday', 2], ['среду|среда|среды|ср|wednesday', 3],
  ['четверг|четверга|чт|thursday', 4], ['пятницу|пятница|пятницы|пт|friday', 5], ['субботу|суббота|субботы|сб|saturday', 6],
];
const MONTHS = ['января|january|jan', 'февраля|february|feb', 'марта|march|mar', 'апреля|april|apr', 'мая|may', 'июня|june|jun', 'июля|july|jul', 'августа|august|aug', 'сентября|september|sep', 'октября|october|oct', 'ноября|november|nov', 'декабря|december|dec'];
const p2 = (n) => String(n).padStart(2, '0');
const hhmm = (min) => `${p2(Math.floor(min / 60) % 24)}:${p2(min % 60)}`;

export function parseLine(input, now = nowWall()) {
  let s = ` ${toEnglish(input.trim().replace(/^(?:[-*•+]\s+)?(?:\[[ xX]?\]\s*)?(?:\d+[.)]\s+)?/, ''), getLang())} `;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const eat = (re) => { const m = s.match(re); if (m) s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length); return m; };
  const out = { kind: 'task', title: '', date: null, start: null, end: null, amount: null, sub: null };
  let m;

  if ((m = eat(/^\s*(идея|idea)\s*[:—–-]?\s+/iu))) out.kind = 'idea';
  else if ((m = eat(/^\s*(заметка|страница|note|page)\s*[:—–-]?\s+/iu))) out.kind = 'page';

  if (out.kind === 'task' && (m = eat(/([+-]?\d[\d\s\u00a0]*(?:[.,]\d{1,2})?)\s*(₽|руб(?:лей|ля|ль|\.)?|€|евро|\$|долл(?:аров|ара|ар)?|£|¥|₴|֏|драм(?:ов|а)?|₸|тенге)(?![\p{L}\p{N}])/iu))) {
    out.amount = Math.abs(Number(m[1].replace(/[\s\u00a0]/g, '').replace(',', '.')));
    const income = m[1].startsWith('+') || rx('доход|получил|получила|получили|пришло|пришла|пришёл|заработал|заработала|income|earned|received').test(s);
    out.kind = income ? 'income' : 'expense';
    eat(rx('доход|расход|потратил|потратила|потратили|income|expense|spent'));
  }

  // --- date ---
  let day = null;
  if (eat(rx('послезавтра|day after tomorrow'))) day = today + 2 * DAY;
  else if (eat(rx('завтра|tomorrow'))) day = today + DAY;
  else if (eat(rx('сегодня|today'))) day = today;
  else if (eat(rx('позавчера'))) day = today - 2 * DAY;
  else if (eat(rx('вчера|yesterday'))) day = today - DAY;
  else if ((m = eat(rx('(?:через|in)\\s+(\\d{1,3})?\\s*(день|дня|дней|days?|неделю|недели|недель|weeks?)')))) day = today + (Number(m[1]) || 1) * (/нед|week/i.test(m[2]) ? 7 : 1) * DAY;
  else if ((m = eat(rx('(\\d{1,2})\\s+(' + MONTHS.join('|') + ')(?:\\s+(\\d{4}))?')))) {
    const mi = MONTHS.findIndex((x) => x.split('|').includes(m[2].toLowerCase()));
    day = Date.UTC(Number(m[3]) || now.getUTCFullYear(), mi, Number(m[1]));
    if (!m[3] && day < today) day = Date.UTC(now.getUTCFullYear() + 1, mi, Number(m[1]));
  } else if ((m = eat(/(?<![\d.])(\d{1,2})\.(0[1-9]|1[0-2])(?:\.(\d{4}|\d{2}))?(?![\d.])/u))) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : now.getUTCFullYear();
    day = Date.UTC(y, Number(m[2]) - 1, Number(m[1]));
    if (!m[3] && day < today) day = Date.UTC(y + 1, Number(m[2]) - 1, Number(m[1]));
  } else {
    for (const [names, wd] of WEEKDAYS) {
      // short forms ("ср", "вт") are common inside other text, so they need a preposition
      const [long, short] = [names.split('|').filter((n) => n.length > 2).join('|'), names.split('|').filter((n) => n.length <= 2).join('|')];
      if (eat(rx(`(?:(?:в|во|on|next)\\s+)?(?:${long})|(?:в|во)\\s+(?:${short})`))) { day = today + (((wd - now.getUTCDay() + 7) % 7) || 7) * DAY; break; }
    }
  }

  // --- time ---
  let from = null, to = null;
  const PART = '(утра|дня|вечера|ночи|am|pm)';
  const mins = (h, mm, part) => {
    h = Number(h);
    if (/вечера|pm|дня/i.test(part || '') && h < 12) h += 12;
    if (/ночи|am|утра/i.test(part || '') && h === 12) h = 0;
    return h < 24 ? h * 60 + Number(mm || 0) : null;
  };
  if (!['expense', 'income', 'idea', 'page'].includes(out.kind)) {
    if ((m = eat(rx(`(?:с|from)\\s+(\\d{1,2})(?:[:.]([0-5]\\d))?\\s*(?:до|to|-|–)\\s*(\\d{1,2})(?:[:.]([0-5]\\d))?(?:\\s*${PART})?`)))) { from = mins(m[1], m[2], m[5]); to = mins(m[3], m[4], m[5]); }
    else if ((m = eat(rx(`(?:(?:в|к|at)\\s+)?(\\d{1,2}):([0-5]\\d)(?:\\s*(?:-|–|до)\\s*(\\d{1,2}):([0-5]\\d))?(?:\\s*${PART})?`)))) { from = mins(m[1], m[2], m[5]); if (m[3]) to = mins(m[3], m[4], m[5]); }
    else if ((m = eat(rx(`(?:(?:в|к|at)\\s+)?(\\d{1,2})\\s*${PART}`)))) from = mins(m[1], 0, m[2]);
    else if ((m = eat(rx('(?:в|at)\\s+(\\d{1,2})(?:\\s*(?:часов|часа|час))?')))) from = mins(m[1], 0);
    else if (eat(rx('в\\s+полдень|at\\s+noon'))) from = 720;
    if (from != null && to == null) {
      if ((m = eat(rx('(?:на|for)\\s+(\\d{1,3})?\\s*(час|часа|часов|hours?|минут|минуты|мин|minutes?|min)')))) to = from + (Number(m[1]) || 1) * (/час|hour/i.test(m[2]) ? 60 : 1);
      else if (eat(rx('на\\s+полчаса'))) to = from + 30;
    }
  }
  if (from != null) {
    out.kind = 'event';
    if (day == null) day = today + (from <= now.getUTCHours() * 60 + now.getUTCMinutes() ? DAY : 0);
    if (to == null) to = from + 60;
    if (to <= from) to += 1440;
    out.start = `${wallYmd(new Date(day))}T${hhmm(from)}`;
    out.end = `${wallYmd(new Date(day + (to >= 1440 ? DAY : 0)))}T${hhmm(to)}`;
  }
  if (day == null && (out.kind === 'expense' || out.kind === 'income')) day = today;
  if (day != null) out.date = wallYmd(new Date(day));

  const title = s.replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').replace(/^[\s,.:;—–-]+|[\s,:;—–-]+$/g, '').trim();
  out.title = title ? title[0].toUpperCase() + title.slice(1) : { expense: 'Расход', income: 'Доход', event: 'Событие' }[out.kind] || '';
  return out;
}

/** Any pasted text: lines, a Markdown checklist, or a Markdown table (first column = what, the rest is read for dates). */
export function parseText(text, now) {
  const rows = [];
  const lines = String(text).split(/\n|;\s+/).map((l) => l.trim()).filter(Boolean);
  lines.forEach((line, i) => {
    if (/^\|.*\|$/.test(line)) {
      const isRule = (l) => /^\|[\s:|-]+\|$/.test(l || '');
      if (isRule(line) || isRule(lines[i + 1])) return; // separator or header row
      rows.push(line.slice(1, -1).split('|').map((c) => c.trim()).filter(Boolean).join(' '));
    } else if (!/^#{1,6}\s/.test(line)) rows.push(line);
  });
  return rows.map((r) => parseLine(r, now)).filter((x) => x.title);
}

// ---------- optional local model (Ollama, on this computer only) ----------
const OLLAMA = 'http://127.0.0.1:11434';
export const MODELS = [
  { id: 'qwen3:1.7b', name: 'Qwen3 1.7B', size: '≈ 1,4 ГБ', note: 'Самая лёгкая. Для Mac с 8 ГБ памяти.' },
  { id: 'qwen3:4b', name: 'Qwen3 4B', size: '≈ 2,5 ГБ', note: 'Золотая середина, хорошо понимает русский.' },
  { id: 'gemma3:4b', name: 'Gemma 3 4B', size: '≈ 3,3 ГБ', note: 'Аккуратна с формулировками и языками.' },
];
export async function localModels() {
  const r = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(1500) });
  const j = await r.json();
  return (j.models || []).filter((m) => !(m.capabilities && !m.capabilities.includes('completion')) && !/embed/i.test(m.name)).map((m) => m.name);
}
export async function pullModel(model, onProgress, signal) {
  const r = await fetch(`${OLLAMA}/api/pull`, { method: 'POST', body: JSON.stringify({ model }), signal });
  if (!r.ok || !r.body) throw new Error('Не удалось начать загрузку');
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const parts = buf.split('\n'); buf = parts.pop();
    for (const p of parts) {
      if (!p.trim()) continue;
      const j = JSON.parse(p);
      if (j.error) throw new Error(j.error);
      if (j.total) onProgress(Math.round(((j.completed || 0) / j.total) * 100));
    }
  }
}
export async function splitWithModel(model, text, signal) {
  const system = !['ru', 'uk'].includes(getLang()) ? `You split a person's note into separate items. Return JSON {"lines": [...]}.
One task, event, expense or idea = one short line in the language of the note.
Copy words about dates and times ("tomorrow", "on Friday", "at 15:00") and sums with a currency into the line exactly as written; never work out dates yourself.
If a date belongs to several items, repeat it in each line. Write expenses as "name 12 €". Start ideas with the word "idea:".
Invent nothing and skip filler words.
Example: "well tomorrow I should see the doctor at 9 am and buy dog food, and the taxi yesterday was 12 euros" → {"lines":["tomorrow at 9 am doctor","tomorrow buy dog food","taxi 12 €"]}` : `Ты разбираешь заметку человека на отдельные дела. Верни JSON {"lines": [...]}.
Одно дело, событие, трата или идея = одна короткая строка на языке заметки.
Слова о дате и времени («завтра», «в пятницу», «в 15:00») и суммы с валютой переписывай в строку дословно, сам даты не вычисляй.
Если дата относится к нескольким делам, повтори её в каждой строке. Траты пиши как «название 350 ₽». Идеи начинай со слова «идея:».
Ничего не выдумывай, пропускай слова-паразиты.
Пример: «ну завтра мне надо бы к врачу в девять утра и ещё купить корм, а вчерашнее такси вышло 400 рублей» → {"lines":["завтра в 9 утра врач","завтра купить корм","такси 400 ₽"]}`;
  const r = await fetch(`${OLLAMA}/api/chat`, {
    method: 'POST', signal,
    body: JSON.stringify({
      model, stream: false, ...(/^qwen3/.test(model) ? { think: false } : {}), options: { temperature: 0 },
      format: { type: 'object', properties: { lines: { type: 'array', items: { type: 'string' } } }, required: ['lines'] },
      messages: [{ role: 'system', content: system }, { role: 'user', content: text }],
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'Модель не ответила');
  return JSON.parse(j.message.content).lines.filter((x) => typeof x === 'string' && x.trim());
}
