import { seedWord } from '../i18n.js';
import { Ic } from './icons.jsx';
import { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { api, go, store, useStore, refreshTree, toast, openPeek } from '../api.js';
import { Modal } from './ui.jsx';
import PageView from './PageView.jsx';
import { fmtDate, todayStr } from '../util.js';
import { setLook } from '../look.js';

// ---------- Command palette ----------
export function Palette() {
  const open = useStore((s) => s.palette);
  const [q, setQ] = useState('');
  const [res, setRes] = useState([]);
  const [sel, setSel] = useState(0);
  const tree = useStore((s) => s.tree);
  const close = () => { store.set({ palette: false }); setQ(''); };

  const actions = useMemo(() => [
    { label: 'Записать словами', icon: 'edit', run: () => store.set({ capture: q || true }) },
    { label: 'Сменить тему', icon: 'half', run: () => setLook({ theme: store.get().look.light ? 'dark' : 'light' }) },
    { label: 'Новая задача', icon: 'done', run: async () => { const r = await api.create({ db_id: 'tasks', title: q || '', props: { date: todayStr() } }); openPeek(r.id); } },
    { label: 'Новая идея для контента', icon: 'idea', run: async () => { const r = await api.create({ db_id: 'content', title: q || '', props: { stage: seedWord('Идея') } }); openPeek(r.id); } },
    { label: 'Записать расход или доход', icon: 'money', run: () => go('money') },
    { label: 'Люди и чаты', icon: 'people', run: () => { location.hash = '#/people'; } },
    { label: 'База из шаблона', icon: 'bases', run: () => store.set({ modal: 'templates' }) },
    { label: 'Новая страница', icon: 'pages', run: async () => { const p = await api.create({ title: q || '', icon: '📄' }); await refreshTree(); go(p.id); } },
    { label: 'Обновить статистику', icon: 'sync', run: async () => { toast('Обновляю статистику…'); const r = await api.sync(); toast(`Готово: ${r.log.filter((l) => l.ok).length} обновлено`); } },
  ], [q]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const t = setTimeout(async () => {
      if (!q.trim()) { setRes(tree.slice(0, 10).map((p) => ({ ...p, page: true }))); return; }
      const r = await api.search(q.trim());
      if (alive) setRes(r.map((p) => ({ ...p, page: true })));
    }, 90);
    return () => { alive = false; clearTimeout(t); };
  }, [q, open, tree]);
  useEffect(() => setSel(0), [q]);

  const items = [...res, ...actions.filter((a) => !q || a.label.toLowerCase().includes(q.toLowerCase()) || res.length < 3)];
  const run = (it) => {
    close();
    if (!it) return;
    if (it.page) { if (it.kind === 'row') openPeek(it.id); else go(it.id); } else it.run();
  };

  return (
    <Modal open={open} onClose={close} width={620} className="palette">
      <input className="pal-input" aria-label="Поиск и действия" autoFocus placeholder="Найти страницу, задачу, видео… или выбрать действие" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
          if (e.key === 'Enter') run(items[sel]);
        }} />
      <div className="pal-list">
        {items.map((it, i) => (
          <button key={(it.id || it.label) + i} className={`pal-item ${i === sel ? 'on' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => run(it)}>
            <span className="pal-ic">{it.page ? it.icon || <Ic n="pages" /> : <Ic n={it.icon} />}</span>
            <span className="pal-t">{it.page ? (it.title || 'Без названия') : it.label}{it.db_title && <em>{it.db_title}</em>}</span>
            {it.snippet && q && <span className="pal-snip">{it.snippet}</span>}
            {!it.page && <span className="pal-kind">действие</span>}
          </button>
        ))}
      </div>
    </Modal>
  );
}

// ---------- Peek (row page in a side sheet) ----------
export function Peek() {
  const id = useStore((s) => s.peek);
  useEffect(() => {
    if (!id) return;
    const k = (e) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('.pop, .bn-suggestion-menu, .mantine-Popover-dropdown, .mantine-Menu-dropdown, .lightbox')) return;
      if (document.activeElement?.closest?.('.peek [contenteditable="true"], .peek input, .peek textarea')) { document.activeElement.blur(); return; }
      store.set({ peek: null });
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [id]);
  return (
    <AnimatePresence>
      {id && (
        <motion.div className="peek-back" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => e.target === e.currentTarget && store.set({ peek: null })}>
          <motion.div className="peek" initial={{ x: 60, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 60, opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 38 }}>
            <div className="peek-bar">
              <button className="icon-btn" aria-label="Закрыть" onClick={() => store.set({ peek: null })}><Ic n="x" /></button>
              <button className="btn ghost small" onClick={() => go(id)}><Ic n="expand" s={16} />Открыть целиком</button>
            </div>
            <PageView id={id} peek />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ---------- Trash ----------
export function Trash() {
  const open = useStore((s) => s.modal === 'trash');
  const [list, setList] = useState([]);
  const load = () => api.trashList().then(setList);
  useEffect(() => { if (open) load(); }, [open]);
  return (
    <Modal open={open} onClose={() => store.set({ modal: null })} width={560}>
      <div className="modal-pad">
        <h2>Корзина<b className="colon">:</b></h2>
        {!list.length && <p className="muted">Пусто.</p>}
        <div className="trash-list">
          {list.map((p) => (
            <div key={p.id} className="trash-row">
              <span>{p.icon || '📄'} {p.title || 'Без названия'}<em>{fmtDate(p.trashed_at)}</em></span>
              <button className="btn ghost small" onClick={async () => { await api.restore(p.id); load(); refreshTree(); toast('Восстановлено'); }}>Вернуть</button>
              <button className="btn ghost small danger" onClick={async () => { if (confirm('Удалить навсегда? Это нельзя отменить.')) { await api.destroy(p.id); load(); } }}>Удалить навсегда</button>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

export function Toast() {
  const t = useStore((s) => s.toast);
  return (
    <AnimatePresence>
      {t && <motion.div key={t.at} className="toast" initial={{ opacity: 0, y: 28, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.97 }} transition={{ type: 'spring', stiffness: 460, damping: 28 }}><b className="colon">:</b> {t.text}</motion.div>}
    </AnimatePresence>
  );
}
