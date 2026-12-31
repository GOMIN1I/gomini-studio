import { tr } from '../i18n.js';
import { Wordmark } from './Wordmark.jsx';
import { Ic } from './icons.jsx';
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { api, store, useStore, refreshDevice, refreshTree, refreshSettings, toast } from '../api.js';
import { Modal } from './ui.jsx';
import { fmtDate } from '../util.js';



const ago = (iso) => {
  if (!iso) return 'ещё не было';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'только что';
  if (s < 3600) return `${Math.floor(s / 60)} мин назад`;
  if (s < 86400) return `${Math.floor(s / 3600)} ч назад`;
  return fmtDate(iso);
};

export async function runDeviceSync() {
  try {
    const r = await api.deviceSync();
    await Promise.all([refreshTree(), refreshSettings(), refreshDevice()]);
    toast(`Синхронизировано с ${r.mac}: ↑${r.sent} ↓${r.received}${r.mediaUp + r.mediaDown ? `, медиа ${r.mediaUp + r.mediaDown}` : ''}`);
  } catch (e) {
    refreshDevice();
    toast(e.message);
  }
}

/** Sidebar control: on iPhone — one tap sync; on Mac — status of the last iPhone sync. */
export function SyncButton() {
  const d = useStore((s) => s.device);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 30000); return () => clearInterval(t); }, []);
  if (!d || d.platform === 'node' || d.platform === 'web') return null;
  if (d.platform === 'mac') {
    return (
      <button className="sync-btn mac" onClick={() => store.set({ modal: 'settings' })}>
        <span className="sync-ic"><Ic n="phone" /></span>
        <span className="sync-t">iPhone<em>{d.lastAt ? `синхр. ${ago(d.lastAt)}` : `код ${d.code}`}</em></span>
      </button>
    );
  }
  if (!d.paired) return <button className="sync-btn" onClick={() => store.set({ modal: 'pair' })}><span className="sync-ic"><Ic n="sync" /></span><span className="sync-t">Подключить Mac<em>синхронизация по Wi‑Fi</em></span></button>;
  return (
    <button className={`sync-btn ${d.syncing ? 'busy' : ''}`} onClick={() => !d.syncing && runDeviceSync()}>
      <motion.span className="sync-ic" animate={{ rotate: d.syncing ? 360 : 0 }} transition={d.syncing ? { repeat: Infinity, duration: 1, ease: 'linear' } : { duration: 0.3 }}><Ic n="sync" /></motion.span>
      <span className="sync-t">{d.syncing ? 'Синхронизирую…' : 'Синхронизировать'}<em>{d.macName ? `${d.macName.replace('GOMINI Studio · ', '')} · ` : ''}{ago(d.lastAt)}</em></span>
    </button>
  );
}

function PairFlow({ onDone }) {
  const [list, setList] = useState(null);
  const [pick, setPick] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const scan = async () => { setList(null); setError(''); try { const r = await api.discover(); setList(r); if (r.length === 1) setPick(r[0].name); } catch (e) { setError(e.message); setList([]); } };
  useEffect(() => { scan(); }, []);
  const pair = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.pair(pick, code);
      if (r.error) throw new Error(tr(r.error));
      await Promise.all([refreshTree(), refreshSettings(), refreshDevice()]);
      toast(`Готово: получено ${r.received} страниц${r.mediaDown ? `, медиа ${r.mediaDown}` : ''}`);
      onDone?.();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="pair">
      <ol className="pair-steps">
        <li>Открой <b>GOMINI STUDIO</b> на Mac (обе в одной Wi‑Fi сети).</li>
        <li>На Mac: внизу сайдбара «iPhone» — там 6‑значный код.</li>
      </ol>
      <div className="pair-list">
        {list === null && <div className="muted small">Ищу Mac в сети…</div>}
        {list?.length === 0 && <div className="muted small">Mac не найден. Проверь, что студия открыта на Mac и iPhone в той же сети. Если iOS спросит доступ к локальной сети — разреши.</div>}
        {list?.map((m) => (
          <button key={m.name} className={`pair-mac ${pick === m.name ? 'on' : ''}`} onClick={() => setPick(m.name)}><Ic n="laptop" />{m.name.replace('GOMINI Studio · ', '')}</button>
        ))}
        <button className="btn ghost small" onClick={scan}>Искать снова</button>
      </div>
      {pick && (
        <div className="pair-code">
          <input className="input code" inputMode="numeric" maxLength={6} aria-label="Код с Mac" placeholder="Код с Mac" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          <button className="btn red" disabled={code.length !== 6 || busy} onClick={pair}>{busy ? 'Синхронизирую…' : 'Подключить'}</button>
        </div>
      )}
      {error && <div className="pair-error">{error}</div>}
    </div>
  );
}

export function PairModal() {
  const open = useStore((s) => s.modal === 'pair');
  return (
    <Modal open={open} onClose={() => store.set({ modal: null })} width={480}>
      <div className="modal-pad">
        <h2>Подключить Mac<b className="colon">:</b></h2>
        {open && <PairFlow onDone={() => store.set({ modal: null })} />}
      </div>
    </Modal>
  );
}

export function SyncSettings() {
  const d = useStore((s) => s.device);
  if (!d || d.platform === 'node' || d.platform === 'web') return null;
  if (d.platform === 'mac') {
    return (
      <div className="sync-box">
        <div>
          <div className="sync-code">{d.code?.replace(/(\d{3})(\d{3})/, '$1 $2')}</div>
          <div className="hint">Код для iPhone. На iPhone: сайдбар → «Подключить Mac» → введи код. Синхронизация идёт по Wi‑Fi: страницы, базы, статистика, деньги и медиа. Последняя: {ago(d.lastAt)}.</div>
        </div>
        <button className="btn ghost small" onClick={async () => { await api.newCode(); refreshDevice(); toast('Новый код. Старый iPhone придётся подключить заново'); }}>Новый код</button>
      </div>
    );
  }
  return (
    <div className="sync-box">
      <div>
        <div className="sync-t">{d.paired ? `Подключено: ${d.macName?.replace('GOMINI Studio · ', '')}` : 'Mac не подключён'}</div>
        <div className="hint">{d.paired ? `Последняя синхронизация: ${ago(d.lastAt)}. Синхронизация идёт сама при открытии приложения и по кнопке в сайдбаре.` : 'Подключи Mac, чтобы всё совпадало на обоих устройствах.'}</div>
      </div>
      {d.paired
        ? <button className="btn ghost small" onClick={async () => { await api.unpair(); refreshDevice(); }}>Отвязать</button>
        : <button className="btn red small" onClick={() => store.set({ modal: 'pair' })}>Подключить</button>}
    </div>
  );
}

/** First launch on iPhone: nothing local yet — bring everything over from the Mac. */
export function Onboarding() {
  return (
    <div className="onboarding">
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}>
        <Wordmark className="ob-logo" />
        <p className="ob-sub">Студия на iPhone. Подключи Mac — и все страницы, базы, статистика и медиа появятся здесь.</p>
        <PairFlow />
      </motion.div>
    </div>
  );
}
