import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, refreshSettings, refreshTree, store, toast, useStore } from '../api.js';
import { parseText } from '../capture.js';
import { CapturedList, saveItem } from './Capture.jsx';
import { LangPicker, LookSettings } from './SettingsView.jsx';
import { Wordmark } from './Wordmark.jsx';

/** First launch: four steps, each one does something real. */
export default function Tour() {
  const settings = useStore((s) => s.settings);
  const modal = useStore((s) => s.modal);
  const ready = useStore((s) => s.treeLoaded);
  const loaded = 'currency' in settings;
  const [closed, setClosed] = useState(false);
  const [step, setStep] = useState(0);
  const [text, setText] = useState('Завтра в 15 созвон с командой');
  const [busy, setBusy] = useState(false);
  const open = modal === 'tour' || (loaded && ready && !settings.tourDone && !closed);
  useEffect(() => { if (modal === 'tour') setStep(0); }, [modal]);
  if (!open) return null;

  const finish = async (next = null) => {
    setClosed(true); store.set({ modal: next });
    try { await api.setSettings({ tourDone: true }); await refreshSettings(); } catch { /* it will offer the tour again next time */ }
  };
  const items = parseText(text);
  const addFirst = async () => {
    setBusy(true);
    try { for (const x of items) await saveItem(x); await refreshTree(); toast('Готово, уже на месте'); setStep(3); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const steps = [
    { h: 'Твоё пространство. На твоём устройстве.', p: 'Страницы, задачи, календарь и деньги в одном месте. Без подписки, и интернет для работы не нужен.', next: ['Начать', () => setStep(1)] },
    { h: 'Как тебе удобнее?', p: 'Поменять можно в любой момент.', body: <><LangPicker /><LookSettings /></>, next: ['Дальше', () => setStep(2)] },
    { h: 'Просто напиши', p: 'Студия сама поймёт, что это и куда положить. Потом Строка открывается по ⌘J.',
      body: <><textarea className="input tour-in" rows={2} aria-label="Первая запись" value={text} onChange={(e) => setText(e.target.value)} /><CapturedList items={items} /></>,
      next: [busy ? 'Добавляю…' : 'Добавить', addFirst, busy || !items.length], skip: ['Пропустить шаг', () => setStep(3)] },
    { h: 'Подключи то, что уже есть', p: 'Всё это по желанию. Студия полностью работает и так.',
      body: <div className="tour-links">
        <button onClick={() => finish('settings:agents')}><b>Свой ИИ-агент</b><span>Claude, Codex, Cursor и другие</span></button>
        <button onClick={() => finish('settings:ai')}><b>Бесплатный ИИ на этом Mac</b><span>Без интернета и аккаунта</span></button>
        <button onClick={() => finish('settings:saidright')}><b>Saidright</b><span>Диктуй вместо того, чтобы печатать</span></button>
        <button onClick={() => finish('settings:data')}><b>Свои файлы</b><span>Word, Excel, PowerPoint, Notion</span></button>
      </div>, next: ['Открыть студию', () => finish()] },
  ];
  const s = steps[step];
  return (
    <motion.div className="tour" role="dialog" aria-modal="true" aria-label="Обучение" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <header><Wordmark /><button className="btn ghost small" onClick={() => finish()}>Пропустить обучение</button></header>
      <AnimatePresence mode="wait">
        <motion.section key={step} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}>
          <h1>{s.h}</h1><p>{s.p}</p>{s.body}
          <div className="row-btns"><button className="btn red" disabled={s.next[2]} onClick={s.next[1]}>{s.next[0]}</button>{step > 0 && <button className="btn ghost" onClick={() => setStep(step - 1)}>Назад</button>}{s.skip && <button className="btn ghost" onClick={s.skip[1]}>{s.skip[0]}</button>}</div>
        </motion.section>
      </AnimatePresence>
      <footer aria-label={`Шаг ${step + 1} из ${steps.length}`}>{steps.map((_, i) => <i key={i} className={i <= step ? 'on' : ''} />)}</footer>
    </motion.div>
  );
}
