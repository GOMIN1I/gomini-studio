import { cap, getLang, LANGS, setLang } from '../i18n.js';
import { Ic } from './icons.jsx';
import { LEADS, leadText, requestPermission, sendTest, setPrefs, useNotify } from '../notify.js';
import { PANELS, resetPanels, setPanel, usePanels } from '../panels.js';
import { useEffect, useRef, useState } from 'react';
import { api, go, refreshSettings, store, toast, useStore, isMobile } from '../api.js';
import { MODELS, localModels, parseText, pullModel } from '../capture.js';
import { exportAll, importFile } from '../exporter.js';
import { setLook } from '../look.js';
import { CapturedList } from './Capture.jsx';
import { SyncSettings } from './DeviceSync.jsx';
import { Modal } from './ui.jsx';

const TABS = [['general', 'Общие'], ['look', 'Внешний вид'], ['notify', 'Уведомления'], ['agents', 'ИИ-агенты'], ['ai', 'Локальный ИИ'], ['saidright', 'Saidright'], ['data', 'Данные'], ['sync', 'Устройства']];

export function Choice({ value, onChange, options, label }) {
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map(([v, t]) => <button key={v} role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{t}</button>)}</div>;
}
const Row = ({ title, hint, children }) => <div className="set-row"><div><b>{title}</b>{hint && <span className="hint">{hint}</span>}</div>{children}</div>;
const copy = async (t) => { try { await navigator.clipboard.writeText(t); toast('Скопировано'); } catch { toast('Не удалось скопировать, выдели текст вручную'); } };

export const LangPicker = () => <label>Язык<select className="input" value={getLang()} onChange={(e) => setLang(e.target.value)}>{LANGS.map(([k, name]) => <option key={k} value={k} lang={k}>{name}</option>)}</select></label>;
export function LookSettings() {
  const look = useStore((s) => s.look);
  const pan = usePanels();
  return (
    <>
      <Row title="Тема"><Choice label="Тема" value={look.theme} onChange={(theme) => setLook({ theme })} options={[['dark', 'Тёмная'], ['light', 'Светлая'], ['auto', 'Как в системе']]} /></Row>
      <Row title="Шёлковый фон" hint="Останавливается, когда окно не в фокусе"><Choice label="Фон" value={look.motion} onChange={(motion) => setLook({ motion })} options={[['live', 'Живой'], ['still', 'Неподвижный'], ['off', 'Выключен']]} /></Row>
      {!isMobile() && <Row title="Панели" hint="Тяни за край, чтобы сделать шире или уже. Двойной клик вернёт обычную ширину"><span className="set-pan">{Object.entries(PANELS).map(([k, p]) => <button key={k} className={`btn small ${pan[k] ? 'on' : ''}`} aria-pressed={!!pan[k]} onClick={() => setPanel(k, { off: !!pan[k] })}>{p.name}</button>)}<button className="btn ghost small" onClick={resetPanels}>Сбросить</button></span></Row>}
    </>
  );
}

const ZONES = Intl.supportedValuesOf?.('timeZone') || [];
function General() {
  const settings = useStore((s) => s.settings);
  const [f, setF] = useState(() => ({ ownerName: settings.ownerName || '', currency: settings.currency || '₽', youtubeApiKey: settings.youtubeApiKey || '', syncHours: settings.syncHours || 6, startedAt: settings.startedAt || '', timezone: settings.timezone || '' }));
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => { try { await api.setSettings({ ...f, syncHours: Number(f.syncHours) || 6 }); await refreshSettings(); toast('Сохранено'); } catch (e) { toast(e.message); } };
  return (
    <>
      <LangPicker />
      <label>Как тебя звать<input className="input" value={f.ownerName} onChange={set('ownerName')} /></label>
      <div className="two">
        <label>Валюта<input className="input" value={f.currency} onChange={set('currency')} /></label>
        <label>Старт контента<input className="input" type="date" value={f.startedAt} onChange={set('startedAt')} /></label>
      </div>
      <label>Часовой пояс<select className="input" value={f.timezone} onChange={set('timezone')}>
        <option value="">Как на устройстве</option>
        {ZONES.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
      </select><span className="hint">Выбери город, если нужно одно и то же время на всех устройствах, даже в поездках.</span></label>
      <label>Ключ YouTube Data API<input className="input" placeholder="AIza…" value={f.youtubeApiKey} onChange={set('youtubeApiKey')} />
        <span className="hint">Нужен только для статистики YouTube. Бесплатно: console.cloud.google.com → YouTube Data API v3 → Create API key.</span></label>
      <label>Обновлять статистику каждые, часов<input className="input" type="number" min="1" value={f.syncHours} onChange={set('syncHours')} /></label>
      <div className="row-btns end"><button className="btn red" onClick={save}>Сохранить</button></div>
    </>
  );
}

function Agents() {
  const path = useStore((s) => s.device?.mcpPath);
  const [client, setClient] = useState('claude-code');
  const p = path || '/путь/к/gomini-mcp.mjs';
  const json = JSON.stringify({ mcpServers: { 'gomini-studio': { command: 'node', args: [p] } } }, null, 2);
  const CLIENTS = {
    'claude-code': ['Claude Code', 'Выполни в Терминале:', `claude mcp add --scope user gomini-studio -- node "${p}"`],
    claude: ['Claude', 'Настройки → Разработчик → Изменить конфигурацию. Вставь и перезапусти Claude:', json],
    codex: ['Codex', 'Добавь в ~/.codex/config.toml:', `[mcp_servers.gomini-studio]\ncommand = "node"\nargs = [${JSON.stringify(p)}]`],
    cursor: ['Cursor', 'Добавь в ~/.cursor/mcp.json:', json],
    other: ['Другой', 'Подойдёт любой клиент с поддержкой MCP по stdio:', `node "${p}"`],
  };
  const [, how, code] = CLIENTS[client];
  return (
    <>
      <p className="set-lead">У тебя уже есть Claude, ChatGPT Codex или Cursor? Подключи его, и он будет читать и менять студию сам. Второй подписки не нужно.</p>
      <Choice label="Клиент" value={client} onChange={setClient} options={Object.entries(CLIENTS).map(([k, v]) => [k, v[0]])} />
      <span className="hint">{how}</span>
      <pre className="set-code">{code}</pre>
      <div className="row-btns"><button className="btn red" onClick={() => copy(code)}>Скопировать</button></div>
      <span className="hint">Нужен Node.js 20 или новее (nodejs.org). Агент видит все страницы и базы студии и может их менять. То, что он прочитал, уходит его провайдеру.</span>
      <h3>Что можно попросить</h3>
      <ul className="set-asks"><li>«Собери из моих заметок план запуска и разложи задачи по неделе»</li><li>«Сколько я потратил на подписки за три месяца?»</li><li>«Сделай базу клиентов и перенеси туда таблицу из этого письма»</li></ul>
    </>
  );
}

const EXAMPLE = 'Завтра в 9 утра врач\nв пятницу с 18 до 20 ужин с Леной\nтакси 400 ₽\nидея: подкаст о переездах';
function LocalAi() {
  const model = useStore((s) => s.settings.localModel);
  const [have, setHave] = useState(undefined); // undefined = checking, null = Ollama is not running
  const [load, setLoad] = useState(null);
  const abort = useRef(null);
  const check = () => localModels().then(setHave).catch(() => setHave(null));
  useEffect(() => { check(); return () => abort.current?.abort(); }, []);
  const choose = async (id) => { await api.setSettings({ localModel: id }); await refreshSettings(); };
  const pull = async (id) => {
    abort.current = new AbortController(); setLoad({ id, pct: 0 });
    try { await pullModel(id, (pct) => setLoad({ id, pct }), abort.current.signal); await check(); await choose(id); toast('Модель готова'); }
    catch (e) { if (e.name !== 'AbortError') toast(`Не загрузилось: ${e.message}`); }
    finally { setLoad(null); }
  };
  const extra = (have || []).filter((m) => !MODELS.some((x) => x.id === m)).map((id) => ({ id, name: id, size: '', note: 'Уже есть на этом Mac' }));
  return (
    <>
      <p className="set-lead">Напиши дела обычными словами, и студия разложит их по календарю, задачам и деньгам.</p>
      <div className="ai-demo"><pre>{EXAMPLE}</pre><CapturedList items={parseText(EXAMPLE)} /></div>
      <Row title="Работает и без ИИ" hint="Даты, время и суммы студия понимает сама. Нажми ⌘J в любом месте."><button className="btn small" onClick={() => store.set({ modal: null, capture: true })}>Попробовать</button></Row>
      <h3>Модель для длинных и путаных заметок</h3>
      <span className="hint">Модель разбивает сплошной текст или надиктованное на отдельные дела. Бесплатно, работает на этом Mac без интернета, текст никуда не отправляется.</span>
      {have === undefined && <span className="hint">Ищу Ollama…</span>}
      {have === null && <Row title="Сначала установи Ollama" hint="Бесплатная программа, которая запускает модели. Установи, открой и вернись сюда."><div className="row-btns"><a className="btn small" href="https://ollama.com/download" target="_blank" rel="noreferrer">Скачать</a><button className="btn small" onClick={check}>Проверить снова</button></div></Row>}
      {have && [...extra, ...MODELS].map((m) => (
        <Row key={m.id} title={<>{m.name} <i className="set-dim">{m.size}</i></>} hint={m.note}>
          {load?.id === m.id ? <button className="btn small" onClick={() => abort.current?.abort()}>{load.pct}% · Остановить</button>
            : model === m.id ? <button className="btn small" onClick={() => choose(null)}>Включена · Выключить</button>
              : have.includes(m.id) ? <button className="btn red small" onClick={() => choose(m.id)}>Включить</button>
                : <button className="btn small" disabled={!!load} onClick={() => pull(m.id)}>Загрузить</button>}
        </Row>
      ))}
    </>
  );
}

const clockOf = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function Notifications() {
  const { prefs, status } = useNotify(), app = !!window.GOMINI_NATIVE;
  const OnOff = ({ k, label }) => <Choice label={label} value={prefs[k] ? 'on' : 'off'} onChange={(v) => setPrefs({ [k]: v === 'on' })} options={[['on', 'Включены'], ['off', 'Выключены']]} />;
  return (
    <>
      <Row title="Все уведомления" hint={status === 'denied' ? 'Система их запретила. Разреши GOMINI STUDIO в системных настройках, раздел «Уведомления»' : status === 'granted' ? 'Система разрешила' : status === 'unsupported' ? 'Этот браузер не умеет уведомления' : 'Нужно разрешение системы'}>
        {status === 'default' || status === 'unknown' ? <button className="btn red small" onClick={requestPermission}>Разрешить</button> : <OnOff k="on" label="Все уведомления" />}</Row>
      {prefs.on && <>
        <Row title="События календаря" hint={app ? 'Приходят, даже когда приложение закрыто' : 'Приходят, пока открыта вкладка'}><select className="input" aria-label="За сколько напомнить" value={prefs.lead} onChange={(e) => setPrefs({ lead: Number(e.target.value) })}>{LEADS.map((m) => <option key={m} value={m}>{m ? cap(leadText(m)) : 'В момент начала'}</option>)}</select></Row>
        <Row title="Задачи на день" hint="Одно уведомление со всеми задачами дня"><span className="set-two">{prefs.tasks && <input className="input" type="time" aria-label="Во сколько" value={clockOf(prefs.tasksAt)} onChange={(e) => { const [h, m] = e.target.value.split(':').map(Number); if (Number.isFinite(h + m)) setPrefs({ tasksAt: h * 60 + m }); }} />}<OnOff k="tasks" label="Задачи на день" /></span></Row>
        <Row title="Сообщения и заявки в друзья" hint="Приходят, пока студия запущена, пусть и свёрнута"><OnOff k="people" label="Сообщения и заявки" /></Row>
        <Row title="Проверка" hint="Придёт через 5 секунд"><button className="btn small" onClick={sendTest}>Прислать пробное</button></Row>
      </>}
    </>
  );
}

const SAIDRIGHT_DMG = 'https://github.com/GOMIN1I/saidright/releases/latest/download/Saidright.dmg';
function Saidright() {
  const [live, setLive] = useState('- [ ] завтра в 12 записать демо\n- [ ] в среду отправить письмо\n- [ ] проверить макет'), mac = /Mac/.test(navigator.platform) && !/iPhone|iPad/.test(navigator.userAgent) && navigator.maxTouchPoints < 2;
  return (
    <>
      <div className="sr-hero"><div className="sr-pill" aria-hidden="true">{[14, 26, 38, 30, 20, 12].map((h, i) => <i key={i} style={{ height: h, animationDelay: `${i * -0.17}s` }} />)}</div><div><h4>Говори вместо того, чтобы печатать</h4><p>Saidright печатает за тебя в любом поле Mac: сказал, и готовый текст уже на месте. Речь распознаётся на самом компьютере.</p></div></div>
      <div className="sr-get">{mac ? <a className="btn red" href={SAIDRIGHT_DMG} download>Скачать для Mac</a> : <p className="muted">Saidright работает на Mac. Открой эту вкладку там, чтобы скачать.</p>}<span className="hint">Бесплатно, 17 МБ. Нужен Mac с чипом Apple и macOS 14 или новее</span></div>
      <h3>Зачем он здесь</h3>
      <div className="sr-why"><div><b>Дела голосом</b><span>Нажми ⌘J и скажи «завтра в 12 записать демо». Студия сама поставит дату.</span></div><div><b>Мысли без набора</b><span>Открой страницу и диктуй. Текст ложится туда, где стоит курсор.</span></div><div><b>Ответы в чатах</b><span>Сообщение другу можно просто сказать.</span></div></div>
      <h3>Попробуй: так студия понимает сказанное</h3>
      <div className="ai-demo"><textarea className="input" rows={4} aria-label="Текст для проверки" value={live} onChange={(e) => setLive(e.target.value)} /><CapturedList items={parseText(live)} /></div>
      <details className="sr-first"><summary>Mac не открывает Saidright в первый раз?</summary><p>Приложение не заверено у Apple, поэтому система спросит разрешение. Открой «Системные настройки», раздел «Конфиденциальность и безопасность», и нажми «Всё равно открыть». Это нужно один раз. Код открыт: <a href="https://github.com/GOMIN1I/saidright" target="_blank" rel="noreferrer">github.com/GOMIN1I/saidright</a></p></details>
    </>
  );
}

export function ImportButton({ className = 'btn small', children = 'Импортировать' }) {
  const ref = useRef();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button className={className} disabled={busy} onClick={() => ref.current.click()}>{busy ? 'Импортирую…' : children}</button>
      <input ref={ref} hidden type="file" multiple onChange={async (e) => {
        const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
        setBusy(true); let last;
        for (const f of files) { try { last = await importFile(f); } catch (err) { toast(`${f.name}: ${err.message}`); } }
        setBusy(false);
        if (last) { store.set({ modal: null }); go(last); toast('Импортировано'); }
      }} />
    </>
  );
}
function Data() {
  const [busy, setBusy] = useState(false);
  const all = async () => { setBusy(true); try { const n = await exportAll(); toast(n ? `Готово. Не поместилось файлов: ${n}` : 'Копия готова'); } catch (e) { toast(e.message); } finally { setBusy(false); } };
  return (
    <>
      <p className="set-lead">Всё, что ты создаёшь, лежит в папке на твоём устройстве. Забрать это можно в любой момент.</p>
      <Row title="Копия всей студии" hint="Один файл .gomini: страницы, базы и медиа до 40 МБ"><button className="btn red small" disabled={busy} onClick={all}>{busy ? 'Собираю…' : 'Сохранить копию'}</button></Row>
      <Row title="Добавить из файла" hint="Word, Excel, PowerPoint, OpenDocument, архив из Notion, календарь .ics, Markdown, CSV, HTML, .gomini. Остальное, включая PDF, станет вложением"><ImportButton /></Row>
      <Row title="Одна страница" hint="Открой её меню → «Экспорт»: Word, PowerPoint, PDF, Markdown, HTML. Для баз: Excel, CSV, .ics" />
      <Row title="Обучение" hint="Четыре коротких шага"><button className="btn small" onClick={() => store.set({ modal: 'tour' })}>Пройти снова</button></Row>
    </>
  );
}
const Sync = () => { const d = useStore((s) => s.device); return ['mac', 'ios'].includes(d?.platform) ? <SyncSettings /> : <p className="set-lead">Синхронизация с iPhone по Wi‑Fi доступна в приложении для Mac.</p>; };
const VIEWS = { general: General, look: LookSettings, notify: Notifications, agents: Agents, ai: LocalAi, saidright: Saidright, data: Data, sync: Sync };

export default function Settings() {
  const modal = useStore((s) => s.modal);
  const open = modal === 'settings' || !!modal?.startsWith?.('settings:');
  const [tab, setTab] = useState('general');
  useEffect(() => { if (modal?.startsWith?.('settings:')) setTab(modal.split(':')[1]); }, [modal]);
  const View = VIEWS[tab];
  return (
    <Modal open={open} onClose={() => store.set({ modal: null })} width={860} className="set-modal">
      <nav className="set-nav" aria-label="Разделы настроек"><h2>Настройки</h2>{TABS.map(([id, t]) => <button key={id} className={tab === id ? 'on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{t}</button>)}</nav>
      <section className="set-body settings" key={tab}><header><h2>{TABS.find((t) => t[0] === tab)[1]}</h2><button className="icon-btn" aria-label="Закрыть" onClick={() => store.set({ modal: null })}><Ic n="x" /></button></header><View /></section>
    </Modal>
  );
}
