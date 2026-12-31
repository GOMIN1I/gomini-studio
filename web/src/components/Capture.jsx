import { weekdays, dayMonth, seedWord, locale } from '../i18n.js';
import { withCur } from '../util.js';
import { Ic } from './icons.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, go, openPeek, refreshTree, store, toast, useStore } from '../api.js';
import { parseText, splitWithModel } from '../capture.js';
import { ensureEvents } from '../dashboards/Calendar.jsx';
import { Modal } from './ui.jsx';

export const KINDS = {
  event: ['calendar', 'Событие', 'Календарь'], task: ['done', 'Задача', 'Задачи'], expense: ['minus', 'Расход', 'Деньги'],
  income: ['gain', 'Доход', 'Деньги'], idea: ['idea', 'Идея', 'Vault'], page: ['pages', 'Страница', 'Страницы'],
};
const DAYS = weekdays('short');
export const whenText = (x) => {
  if (!x.date) return '';
  const d = new Date(`${x.date}T12:00:00Z`);
  const day = `${DAYS[(d.getUTCDay() + 6) % 7]}, ${dayMonth(d.getUTCDate(), d.getUTCMonth(), 'short')}`;
  return x.start ? `${day}, ${x.start.slice(11)}–${x.end.slice(11)}` : day;
};

export async function saveItem(x) {
  if (x.kind === 'event') { await ensureEvents(); return api.create({ db_id: 'events', title: x.title, props: { start: x.start, end: x.end, allday: false } }); }
  if (x.kind === 'expense' || x.kind === 'income') return api.create({ db_id: 'finance', title: x.title, props: { type: seedWord(x.kind === 'income' ? 'Доход' : 'Расход'), amount: x.amount, date: x.date } });
  if (x.kind === 'idea') return api.create({ db_id: 'vault', title: x.title, props: { type: seedWord('Идея') } });
  if (x.kind === 'page') return api.create({ title: x.title, icon: '📄' });
  return api.create({ db_id: 'tasks', title: x.title, props: { done: false, ...(x.date ? { date: x.date } : {}) } });
}

export function CapturedList({ items, onDrop }) {
  const cur = useStore((s) => s.settings.currency) || '₽';
  return (
    <ul className="cap-list">
      {items.map((x, i) => (
        <li key={i}>
          <span className="cap-ic"><Ic n={KINDS[x.kind][0]} /></span>
          <span className="cap-t">{x.title}<em>{[KINDS[x.kind][2], whenText(x)].filter(Boolean).join(', ')}</em></span>
          {x.amount != null && <b className="cap-sum">{x.kind === 'income' ? '+' : '−'}{withCur(x.amount.toLocaleString(locale()), cur)}</b>}
          {onDrop && <button className="icon-btn" aria-label={`Не добавлять: ${x.title}`} onClick={() => onDrop(i)}><Ic n="x" s={16} /></button>}
        </li>
      ))}
    </ul>
  );
}

/** «Строка»: say it in plain words, see where it will land, press Enter. */
export default function Capture() {
  const open = useStore((s) => s.capture);
  const model = useStore((s) => s.settings.localModel);
  const [text, setText] = useState('');
  const [fromAi, setFromAi] = useState(null); // lines a local model returned for exactly this text
  const [dropped, setDropped] = useState([]);
  const [busy, setBusy] = useState('');
  const abort = useRef(null);
  const items = useMemo(() => parseText(fromAi || text), [text, fromAi]);
  const shown = items.map((x, i) => ({ x, i })).filter(({ i }) => !dropped.includes(i));
  const close = () => { abort.current?.abort(); store.set({ capture: false }); };
  const change = (v) => { setText(v); setFromAi(null); setDropped([]); };
  useEffect(() => { if (open) { change(typeof open === 'string' ? open : ''); setBusy(''); } }, [open]);

  const think = async () => {
    abort.current = new AbortController();
    setBusy('ai');
    try { const lines = await splitWithModel(model, text, abort.current.signal); setFromAi(lines.join('\n')); setDropped([]); }
    catch (e) { if (e.name !== 'AbortError') toast('Локальная модель не ответила. Проверь, что Ollama запущена'); }
    finally { setBusy(''); }
  };
  const save = async () => {
    if (!shown.length || busy) return;
    setBusy('save');
    const made = []; let failed = 0;
    for (const { x } of shown) { try { made.push([x, await saveItem(x)]); } catch { failed++; } }
    await refreshTree().catch(() => {});
    setBusy('');
    if (failed) return toast(`Добавлено ${made.length}, не получилось ${failed}`);
    close();
    if (made.length === 1) { const [x, r] = made[0]; toast(`${KINDS[x.kind][1]}: ${x.title}`); if (x.kind === 'page') go(r.id); else if (x.kind === 'task' && !x.date) openPeek(r.id); }
    else toast(`Разложено по местам: ${made.length}`);
    return undefined;
  };

  return (
    <Modal open={!!open} onClose={close} width={640} className="capture">
      <textarea autoFocus rows={3} value={text} onChange={(e) => change(e.target.value)} aria-label="Что записать"
        placeholder="Завтра в 15 созвон с Аней" onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); save(); } }} />
      {shown.length > 0
        ? <CapturedList items={shown.map((s) => s.x)} onDrop={shown.length > 1 ? (k) => setDropped([...dropped, shown[k].i]) : null} />
        : (
          <div className="cap-hints">
            {['В пятницу с 10 до 12 съёмка', 'Кофе 350 ₽', 'Идея: снять день без телефона', 'Через 2 дня сдать отчёт'].map((h) => <button key={h} onClick={() => change(h)}>{h}</button>)}
          </div>
        )}
      <div className="cap-foot">
        <span className="hint">Каждая строка — отдельная запись. Shift + Enter переносит строку.</span>
        {model && text.trim().length > 25 && <button className="btn small" disabled={!!busy} onClick={think}>{busy === 'ai' ? 'Разбираю…' : 'Разобрать с ИИ'}</button>}
        <button className="btn red small" disabled={!shown.length || !!busy} onClick={save}>{busy === 'save' ? 'Добавляю…' : shown.length > 1 ? `Добавить ${shown.length}` : 'Добавить'}</button>
      </div>
    </Modal>
  );
}
