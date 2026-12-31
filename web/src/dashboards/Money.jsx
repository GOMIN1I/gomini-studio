import { isWord, seedWord, tr } from '../i18n.js';
import { Ic, act } from '../components/icons.jsx';
import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { api, useLive, useDb, openPeek, toast, useStore } from '../api.js';
import { Chip } from '../components/ui.jsx';
import { GroupedBars, HBars } from '../components/charts.jsx';
import { Database } from '../components/db/Database.jsx';
import { fmtMoney, monthName, monthShort, todayStr, fmtDate, optColor } from '../util.js';

const INCOME = '#3987e5';
const EXPENSE = '#d95926';

export default function Money() {
  const [month, setMonth] = useState(todayStr().slice(0, 7));
  const { data } = useLive(() => api.money(month), [month]);
  const cur = useStore((s) => s.settings.currency) || '₽';
  const f = (v) => fmtMoney(v, cur);
  const shift = (n) => { const [y, m] = month.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };
  if (!data) return <div className="dash-skeleton" />;
  const diff = (a, b) => (b ? `${a >= b ? '+' : '−'}${Math.abs(Math.round(((a - b) / Math.abs(b)) * 100))}% к прошлому месяцу` : 'прошлый месяц пуст');

  return (
    <div className="money">
      <div className="month-switch">
        <button className="btn ghost small" aria-label="Прошлый месяц" onClick={() => shift(-1)}><Ic n="left" /></button>
        <AnimatePresence mode="wait"><motion.span key={month} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>{monthName(month)}</motion.span></AnimatePresence>
        <button className="btn ghost small" aria-label="Следующий месяц" onClick={() => shift(1)}><Ic n="right" /></button>
      </div>

      <div className="tiles">
        <motion.div className="tile"><div className="tile-label">Доход</div><div className="tile-num">{f(data.income)}</div><div className="tile-sub">{diff(data.income, data.pIncome)}</div></motion.div>
        <motion.div className="tile"><div className="tile-label">Расход</div><div className="tile-num">{f(data.expense)}</div><div className="tile-sub">{diff(data.expense, data.pExpense)}</div></motion.div>
        <motion.div className={`tile ${data.net > 0 ? 'pos' : data.net < 0 ? 'neg' : ''}`}><div className="tile-label">Итог месяца</div><div className="tile-num">{f(data.net)}</div><div className="tile-sub">{data.net === 0 ? 'доход и расход равны' : data.net > 0 ? 'в плюсе' : 'в минусе'}</div></motion.div>
        <motion.div className="tile"><div className="tile-label">Баланс за всё время</div><div className="tile-num">{f(data.balance)}</div><div className="tile-sub">доходы минус расходы</div></motion.div>
      </div>

      <QuickAdd />

      <motion.div className="panel">
        <div className="panel-h">12 месяцев</div>
        <GroupedBars data={data.months.map((m) => ({ label: monthShort(m.month), full: monthName(m.month), income: m.income, expense: m.expense }))}
          series={[{ key: 'income', name: 'Доход', color: INCOME }, { key: 'expense', name: 'Расход', color: EXPENSE }]} format={f} />
      </motion.div>

      <div className="two-col">
        <motion.div className="panel">
          <div className="panel-h">Откуда деньги</div>
          <HBars items={data.incomeByCategory.map((x) => ({ ...x, name: tr(x.name), color: INCOME }))} format={f} empty="Доходов в этом месяце нет" />
        </motion.div>
        <motion.div className="panel">
          <div className="panel-h">Куда уходят</div>
          <HBars items={data.expenseByCategory.map((x) => ({ ...x, name: tr(x.name), color: EXPENSE }))} format={f} empty="Расходов в этом месяце нет" />
        </motion.div>
      </div>

      <div className="two-col">
        <motion.div className="panel">
          <div className="panel-h">Операции месяца</div>
          {data.recent.length ? data.recent.map((r) => (
            <div key={r.id} className="op-row" {...act(() => openPeek(r.id))}>
              <span className="op-date">{fmtDate(r.date, false)}</span>
              <span className="op-title">{r.title || tr(r.category)}<em>{tr(r.category)}</em></span>
              <span className={`op-amt ${isWord('Расход', r.type) ? 'neg' : 'pos'}`}>{isWord('Расход', r.type) ? '−' : '+'}{f(r.amount)}</span>
            </div>
          )) : <div className="chart-empty small">Пусто. Добавь первую операцию выше.</div>}
        </motion.div>
        <motion.div className="panel">
          <div className="panel-h">Регулярные платежи</div>
          {data.recurring.length ? data.recurring.map((r) => (
            <div key={r.id} className="op-row" {...act(() => openPeek(r.id))}>
              <span className="op-title">{r.title}<em>{tr(r.category)}</em></span>
              <span className={`op-amt ${isWord('Расход', r.type) ? 'neg' : 'pos'}`}>{f(r.amount)}</span>
            </div>
          )) : <div className="chart-empty small">Подписки и регулярные доходы: отметь «Регулярно» у операции</div>}
        </motion.div>
      </div>

      <section className="home-section">
        <h2 className="section-h">Все операции<b>:</b></h2>
        <Database dbId="finance" viewId="table" />
      </section>
      <h2 className="section-h notes-h">Заметки<b>:</b></h2>
    </div>
  );
}

function QuickAdd() {
  const { db } = useDb('finance');
  const [type, setType] = useState(() => seedWord('Расход'));
  const [amount, setAmount] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [date, setDate] = useState(todayStr());
  const cat = db?.schema?.find((p) => p.id === 'category');
  const submit = async (e) => {
    e.preventDefault();
    if (!amount) return;
    await api.create({ db_id: 'finance', title: title || category || type, props: { type, amount: Number(amount), category: category || null, date } });
    toast(`${isWord('Доход', type) ? 'Доход' : 'Расход'} записан`);
    setAmount(''); setTitle('');
  };
  return (
    <motion.form className="panel quick-add" onSubmit={submit}>
      <div className="seg">
        {[seedWord('Доход'), seedWord('Расход')].map((t) => <button type="button" key={t} className={type === t ? 'on' : ''} onClick={() => setType(t)}>{isWord('Доход', t) ? 'Доход' : 'Расход'}</button>)}
      </div>
      <input className="input amount" type="number" inputMode="decimal" aria-label="Сумма" placeholder="Сумма" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <input className="input" aria-label="За что" placeholder="За что" value={title} onChange={(e) => setTitle(e.target.value)} />
      <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
        <option value="">Категория</option>
        {cat?.options.map((o) => <option key={o.id}>{o.name}</option>)}
      </select>
      <input className="input" type="date" aria-label="Дата" value={date} onChange={(e) => setDate(e.target.value)} />
      <button className="btn red" type="submit">Записать</button>
    </motion.form>
  );
}
