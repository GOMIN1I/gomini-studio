import { Ic } from './icons.jsx';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { refreshTree, go, store, toast, useStore } from '../api.js';
import { inviteLive } from './Share.jsx';
import { parseText } from '../capture.js';
import { commonSlots } from '../common-time.js';
import * as H from '../hub.js';
import { currentZone, instant, toWall, wallYmd, zoneLabel } from '../tz.js';
import { saveItem, whenText } from './Capture.jsx';
import { MenuItem, Modal, Popover, usePop } from './ui.jsx';

export const toChat = (id) => { location.hash = `#/people${id ? `/${id}` : ''}`; };
const p2 = (n) => String(n).padStart(2, '0');
const clock = (ms) => { const w = toWall(new Date(ms)); return `${p2(w.getUTCHours())}:${p2(w.getUTCMinutes())}`; };
const dayOf = (ms) => { const w = toWall(new Date(ms)); return whenText({ date: wallYmd(w) }); };
const attempt = async (fn, done) => { try { const r = await fn(); if (done) toast(done); return r ?? true; } catch (e) { toast(e.message); return null; } };

export function Avatar({ p, size = 36, online }) {
  const hue = [...(p?.handle || '')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span className="ava" style={{ '--sz': `${size}px`, '--h': hue }} aria-hidden="true">
      {p?.avatar ? <img src={p.avatar} alt="" /> : <b>{(p?.name || p?.handle || '?').trim()[0]?.toUpperCase()}<i>:</i></b>}
      {online && <em />}
    </span>
  );
}
const GroupAva = ({ size = 36, children }) => <span className="ava plain" style={{ '--sz': `${size}px` }} aria-hidden="true">{children}</span>;

export default function People() {
  const s = H.useHub();
  if (s.status === 'boot') return <div className="page-loading"><span /></div>;
  return s.status === 'in' ? <Inside s={s} /> : <Door s={s} />;
}

// ---------- sign in / sign up ----------
function Door({ s }) {
  const [mode, setMode] = useState('up');
  const [f, setF] = useState({ url: s.url, name: store.get().settings.ownerName || '', handle: '', password: '', code: '', invite: '' });
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [fresh, setFresh] = useState(null), [invite, setInvite] = useState(false);
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setErr(''); };
  const swap = (m) => { setMode(m); setErr(''); };
  const submit = async (e) => {
    e.preventDefault(); if (busy) return; setBusy(true); setErr('');
    try {
      const hub = await H.checkHub(f.url);
      if (mode === 'up') { if (hub.invite && !f.invite) { setInvite(true); throw new Error('Этот сервер пускает по коду приглашения'); } setFresh(await H.signUp(f)); }
      else if (mode === 'in') await H.signIn(f);
      else await H.recover(f);
    } catch (x) { setErr(x.message || 'Не получилось'); } finally { setBusy(false); }
  };
  if (fresh) return <SaveCode code={fresh.code} done={fresh.done} />;
  const T = { up: ['Свои люди', 'Чаты, общие дела и передача страниц прямо из студии. Переписку прочтут только те, кому ты пишешь.', 'Создать аккаунт'], in: ['С возвращением', 'Чаты откроются после входа.', 'Войти'], rec: ['Новый пароль', 'Понадобится код восстановления. Его показали при создании аккаунта.', 'Сменить пароль и войти'] }[mode];
  return (
    <div className="door">
      <motion.form key={mode} onSubmit={submit} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}>
        <h1>{T[0]}<b className="colon">:</b></h1><p>{T[1]}</p>
        {mode === 'up' && <label>Имя<input className="input" value={f.name} onChange={set('name')} maxLength={40} autoComplete="name" required /></label>}
        <label>Ник<input className="input" value={f.handle} onChange={set('handle')} maxLength={20} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" placeholder="latin_letters" required />{mode === 'up' && <span className="hint">По нику тебя найдут друзья. Почта и телефон не нужны.</span>}</label>
        {mode === 'rec' && <label>Код восстановления<input className="input" value={f.code} onChange={set('code')} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" autoComplete="off" required /></label>}
        <label>{mode === 'rec' ? 'Новый пароль' : 'Пароль'}<input className="input" type="password" value={f.password} onChange={set('password')} minLength={mode === 'in' ? 1 : 10} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} required />{mode !== 'in' && <span className="hint">Не короче 10 символов. Сервер его не узнает.</span>}</label>
        {invite && mode === 'up' && <label>Код приглашения<input className="input" value={f.invite} onChange={set('invite')} required /></label>}
        <label>Сервер<input className="input" value={f.url} onChange={set('url')} placeholder="https://hub.example.com" autoCapitalize="none" spellCheck={false} required /><span className="hint">Друзья находят друг друга на одном сервере. Можно поднять свой: команда npm run hub.</span></label>
        {err && <p className="door-err" role="alert">{err}</p>}
        <button className="btn red" disabled={busy}>{busy ? 'Секунду…' : T[2]}</button>
        <div className="door-alt">
          {mode !== 'up' && <button type="button" onClick={() => swap('up')}>Создать аккаунт</button>}
          {mode !== 'in' && <button type="button" onClick={() => swap('in')}>Уже есть аккаунт</button>}
          {mode === 'in' && <button type="button" onClick={() => swap('rec')}>Не помню пароль</button>}
        </div>
      </motion.form>
    </div>
  );
}
function SaveCode({ code, done }) {
  const [kept, setKept] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(code); toast('Скопировано'); } catch { toast('Выдели код и скопируй вручную'); } };
  return (
    <div className="door"><form onSubmit={(e) => { e.preventDefault(); attempt(done); }}>
      <h1>Сохрани код<b className="colon">:</b></h1>
      <p>Если забудешь пароль, аккаунт вернёт только этот код. Ни мы, ни сервер восстановить его не можем.</p>
      <div className="code" aria-label="Код восстановления">{code}</div>
      <button type="button" className="btn" onClick={copy}>Скопировать</button>
      <label className="check"><input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} /> Код сохранён в надёжном месте</label>
      <button className="btn red" disabled={!kept}>Готово</button>
    </form></div>
  );
}

// ---------- the list + the open chat ----------
function Inside({ s }) {
  const id = useStore((x) => x.route.thread), t = s.threads.find((x) => x.id === id);
  const [box, setBox] = useState(null); // add | group | me | { person }
  const fresh = s.friends.filter((f) => !s.threads.some((x) => x.peer?.id === f.id));
  const start = async (p) => { const c = await attempt(() => H.openChat(p)); if (c) { setBox(null); toChat(c); } };
  return (
    <div className={`people ${id ? 'in-chat' : ''}`}>
      <section className="pl-list" aria-label="Чаты">
        <header>
          <button className="pl-me" onClick={() => setBox('me')}><Avatar p={s.me} size={38} /><span><b>{s.me?.name}</b><em>{s.online ? s.me?.status || `@${s.me?.handle}` : 'Соединяюсь…'}</em></span></button>
        </header>
        <div className="pl-new"><button className="btn red small" onClick={() => setBox('add')}>Добавить друга</button><button className="btn small" disabled={!s.friends.length} onClick={() => setBox('group')}>Группа</button></div>
        {s.incoming.map((p) => (
          <div className="pl-ask" key={p.id}><Avatar p={p} /><span><b>{p.name}</b><em>{`@${p.handle} хочет дружить`}</em></span>
            <div className="row-btns"><button className="btn red small" onClick={() => attempt(() => H.askFriend(p.id), 'Теперь вы друзья')}>Принять</button><button className="btn ghost small" onClick={() => attempt(() => H.removeFriend(p.id))}>Отклонить</button></div></div>
        ))}
        <nav>
          {s.threads.map((x) => (
            <button key={x.id} className={`pl-row ${x.id === id ? 'on' : ''}`} onClick={() => toChat(x.id)}>
              {x.peer ? <Avatar p={x.peer} online={s.friends.find((f) => f.id === x.peer.id)?.online} /> : <GroupAva><Ic n={x.kind === 'self' ? 'edit' : 'people'} /></GroupAva>}
              <span><b>{x.name}</b><em>{x.last?.sender === s.me.id && x.kind !== 'self' ? 'Ты: ' : ''}{H.preview(x.last)}</em></span>
              {x.unread > 0 && <i className="side-badge">{x.unread}</i>}
            </button>
          ))}
          {fresh.map((p) => <button key={p.id} className="pl-row" onClick={() => start(p)}><Avatar p={p} online={p.online} /><span><b>{p.name}</b><em>Написать первым</em></span></button>)}
          {!s.threads.some((x) => x.kind === 'self') && <button className="pl-row" onClick={async () => { const c = await attempt(H.openSelf); if (c) toChat(c); }}><GroupAva><Ic n="edit" /></GroupAva><span><b>Себе</b><em>Заметки и капсулы в будущее</em></span></button>}
        </nav>
        {s.outgoing.length > 0 && <p className="pl-wait">{`Ждём ответа: ${s.outgoing.map((p) => `@${p.handle}`).join(', ')}`}</p>}
      </section>
      {t ? <Chat key={t.id} t={t} s={s} onPerson={(person) => setBox({ person })} />
        : <section className="pl-empty"><h2>{s.friends.length ? 'Выбери чат' : 'Пока никого'}<b className="colon">:</b></h2><p>{s.friends.length ? 'Можно найти общее время, послать страницу или капсулу.' : 'Добавь друга по нику, и сможете писать, делиться страницами и искать общее время.'}</p></section>}
      <AddFriend open={box === 'add'} close={() => setBox(null)} me={s.me} />
      <NewGroup open={box === 'group'} close={() => setBox(null)} friends={s.friends} />
      <MyProfile open={box === 'me'} close={() => setBox(null)} s={s} />
      <Person p={box?.person} close={() => setBox(null)} s={s} write={start} />
    </div>
  );
}

// ---------- chat ----------
function Chat({ t, s, onPerson }) {
  const msgs = s.messages[t.id], scroll = useRef(), stick = useRef(true), menu = usePop();
  useEffect(() => { H.loadMessages(t.id).then(() => H.markRead(t.id)).catch((e) => toast(e.message)); }, [t.id]);
  useEffect(() => { const f = () => { if (document.visibilityState === 'visible') H.markRead(t.id).catch(() => {}); }; window.addEventListener('focus', f); return () => window.removeEventListener('focus', f); }, [t.id]);
  useLayoutEffect(() => { const el = scroll.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [msgs?.at(-1)?.seq, msgs?.length, s.typing[t.id]]);
  const older = async () => { const el = scroll.current, h = el.scrollHeight; stick.current = false; await H.loadMessages(t.id, true); requestAnimationFrame(() => { el.scrollTop = el.scrollHeight - h; }); };
  const accepted = useMemo(() => { const m = {}; for (const x of msgs || []) if (x.data?.t === 'accept') (m[x.data.ref] ||= []).push(x.sender); return m; }, [msgs]);
  const who = (id) => t.members.find((m) => m.id === id), online = t.peer && s.friends.find((f) => f.id === t.peer.id)?.online;
  const ty = s.typing[t.id], typist = ty && Date.now() - ty.at < 4000 ? who(ty.user) : null;
  const canWrite = t.kind !== 'dm' || s.friends.some((f) => f.id === t.peer?.id);
  const seenTo = Math.min(...t.members.filter((m) => m.id !== s.me.id).map((m) => m.seen));
  const lastMine = msgs?.findLast((m) => m.sender === s.me.id && m.data?.t !== 'accept');
  let day = '';
  return (
    <section className="chat" aria-label={t.name}>
      <header>
        <button className="icon-btn chat-back" aria-label="К списку чатов" onClick={() => toChat()}><Ic n="left" s={22} /></button>
        <button className="pl-me" disabled={!t.peer} onClick={() => onPerson(t.peer)}>
          {t.peer ? <Avatar p={t.peer} online={online} /> : <GroupAva><Ic n={t.kind === 'self' ? 'edit' : 'people'} /></GroupAva>}
          <span><b>{t.name}</b><em>{typist ? `${typist.name} пишет…` : t.peer ? t.peer.status || (online ? 'В сети' : `@${t.peer.handle}`) : t.kind === 'self' ? 'Видишь только ты' : t.members.map((m) => m.name).join(', ')}</em></span>
        </button>
        {t.kind === 'group' && <><button className="icon-btn" aria-label="Меню группы" onClick={menu.toggle}><Ic n="more" /></button>
          <Popover anchor={menu.anchor} open={menu.open} onClose={menu.close} width={220} align="end"><MenuItem icon="x" danger onClick={async () => { menu.close(); if (confirm(`Выйти из «${t.name}»? Вернуться самому не получится.`) && await attempt(() => H.leaveGroup(t.id))) toChat(); }}>Выйти из группы</MenuItem></Popover></>}
      </header>
      <div className="chat-log" ref={scroll} onScroll={(e) => { const x = e.currentTarget; stick.current = x.scrollHeight - x.scrollTop - x.clientHeight < 80; }}>
        <div className="chat-in">
          {s.more[t.id] && <button className="btn ghost small" onClick={() => attempt(older)}>Показать раньше</button>}
          {msgs?.length === 0 && <p className="chat-first">{t.kind === 'self' ? 'Напиши себе или отправь капсулу: она закроется и придёт в выбранный день.' : 'Напиши «завтра в 15 созвон», и сообщение станет делом, которое можно добавить в календарь.'}</p>}
          {(msgs || []).map((m, i) => {
            const d = dayOf(m.at), sep = d !== day; day = d;
            const prev = msgs[i - 1], first = sep || prev?.sender !== m.sender || prev?.data?.t === 'accept';
            return (
              <div key={m.id} style={{ display: 'contents' }}>
                {sep && <div className="chat-day">{d}</div>}
                <Message m={m} t={t} me={s.me} first={first} author={who(m.sender)} accepted={accepted[m.id] || []} names={who} />
                {m === lastMine && t.kind !== 'self' && !m.sealed && m.seq <= seenTo && !msgs.slice(i + 1).some((x) => x.sender !== s.me.id) && <span className="chat-seen">Прочитано</span>}
              </div>
            );
          })}
        </div>
      </div>
      {canWrite ? <Composer t={t} /> : <p className="chat-closed">Писать можно только друзьям.</p>}
    </section>
  );
}

function Message({ m, t, me, first, author, accepted, names }) {
  const mine = m.sender === me.id, d = m.data || {};
  if (d.t === 'accept') return <div className="chat-sys">{`${mine ? 'Ты' : author?.name || 'Кто-то'}: добавлено «${d.title}»`}</div>;
  const body = m.sealed ? <Capsule m={m} /> : m.burn ? <Note m={m} mine={mine} />
    : d.t === 'text' ? <><span className="b-text">{links(d.text)}</span>{m.opens > 0 && <span className="b-sub">{`Капсула. Открылась ${dayOf(m.opens)}`}</span>}</>
      : d.t === 'card' ? <Card m={m} t={t} mine={mine} accepted={accepted} me={me} names={names} />
        : d.t === 'page' ? <PageCard d={d} mine={mine} />
          : d.t === 'live' ? <LiveCard d={d} t={t} mine={mine} />
          : d.t === 'window' ? <Window m={m} t={t} mine={mine} />
            : <span className="b-text b-dim">{d.t === 'broken' ? 'Не удалось расшифровать сообщение' : 'Это сообщение из более новой версии студии'}</span>;
  return (
    <motion.div className={`msg ${mine ? 'mine' : ''} ${first ? 'first' : ''}`} initial={{ opacity: 0, y: 8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}>
      {!mine && first && t.kind === 'group' && <b className="msg-who">{author?.name || 'Удалённый аккаунт'}</b>}
      <div className={`bubble ${m.sealed || m.burn || d.t !== 'text' ? 'rich' : ''}`}>{body}<time>{clock(m.at)}</time></div>
    </motion.div>
  );
}
const links = (text) => String(text).split(/(https?:\/\/[^\s<>"]+)/).map((x, i) => (i % 2 ? <a key={i} href={x} target="_blank" rel="noreferrer noopener">{x}</a> : x));

const Capsule = ({ m }) => { const days = Math.ceil((m.opens - Date.now()) / 864e5); return <div className="b-card"><b>Капсула закрыта</b><span>{`Откроется ${dayOf(m.opens)} в ${clock(m.opens)}`}{days > 1 ? `, через ${days} дн.` : ''}</span></div>; };

function Note({ m, mine }) {
  const [text, setText] = useState(null), [busy, setBusy] = useState(false);
  if (text != null) return <div className="b-card note"><span className="b-text">{links(text)}</span><button className="btn small" onClick={() => setText(null)}>Прочитано, стереть</button><span>С сервера записка уже удаляется</span></div>;
  if (m.burned) return <div className="b-card"><span>Записка прочитана и стёрта</span></div>;
  if (mine) return <div className="b-card"><b>Одноразовая записка</b><span>Исчезнет, когда её прочтут</span></div>;
  return <div className="b-card"><b>Одноразовая записка</b><span>Откроется только один раз</span><button className="btn red small" disabled={busy} onClick={async () => { setBusy(true); const d = await attempt(() => H.openNote(m)); if (d?.text != null) setText(d.text); setBusy(false); }}>Прочитать</button></div>;
}

// times travel as instants, so each person sees them on their own clock
const itemWhen = (x) => { if (!x.start) return whenText(x); const a = toWall(new Date(x.start)); return `${whenText({ date: wallYmd(a) })} · ${clock(x.start)}–${clock(x.end)}`; };
const safeItem = (x) => { // the card came from another device: take only what a card can hold
  const title = String(x?.title || 'Дело').slice(0, 300), s = Date.parse(x?.start), e = Date.parse(x?.end);
  if (x?.kind === 'event' && s && e) return { kind: 'event', title, start: new Date(s).toISOString(), end: new Date(e).toISOString() };
  return { kind: 'task', title, date: /^\d{4}-\d{2}-\d{2}$/.test(x?.date) ? x.date : null };
};
async function acceptCard(m, t) { const x = safeItem(m.data.item); await saveItem(x); await H.send(t.id, { t: 'accept', ref: m.id, title: x.title }); }
function Card({ m, t, mine, accepted, me, names }) {
  const [busy, setBusy] = useState(false), x = safeItem(m.data.item), done = accepted.includes(me.id), others = accepted.filter((u) => u !== m.sender && u !== me.id);
  return (
    <div className="b-card">
      <b><Ic n={x.kind === 'event' ? 'calendar' : 'done'} s={16} /> {x.title}</b>{itemWhen(x) && <span>{itemWhen(x)}</span>}
      {mine ? <span>{others.length ? `Добавили: ${others.map((u) => names(u)?.name).filter(Boolean).join(', ')}` : t.kind === 'self' ? '' : 'Ждёт ответа'}</span>
        : done ? <span>{x.kind === 'event' ? 'Есть у тебя в календаре' : 'Есть у тебя в задачах'}</span>
          : <button className="btn red small" disabled={busy} onClick={async () => { setBusy(true); await attempt(() => acceptCard(m, t), x.kind === 'event' ? 'В календаре' : 'В задачах'); setBusy(false); }}>{x.kind === 'event' ? 'В календарь' : 'Взять себе'}</button>}
    </div>
  );
}
function PageCard({ d, mine }) {
  const [busy, setBusy] = useState(false), n = Number(d.count) || 1;
  const take = async () => { setBusy(true); const id = await attempt(() => H.takePage(d), 'Страница теперь у тебя'); setBusy(false); if (typeof id === 'string') go(id); };
  return <div className="b-card"><b>{String(d.icon || '📄').slice(0, 8)} {d.title}</b><span>{n > 1 ? `Со вложенными: ${n}` : 'Страница'} · {d.size > 1e6 ? `${(d.size / 1e6).toFixed(1)} МБ` : `${Math.max(1, Math.round(d.size / 1e3))} КБ`}</span>{!mine && <button className="btn red small" disabled={busy} onClick={take}>{busy ? 'Забираю…' : 'Забрать себе'}</button>}</div>;
}
function LiveCard({ d, t, mine }) {
  const [busy, setBusy] = useState(false);
  return <div className="b-card"><b>{String(d.icon || '📄').slice(0, 8)} {String(d.title || '').slice(0, 200)}</b><span>{mine ? 'Приглашение править вместе' : 'Можно править вместе, в одно время'}</span><button className="btn red small" disabled={busy} onClick={async () => { setBusy(true); try { const { joinLive } = await import('../live.js'); await joinLive(t.id, d); refreshTree(); } catch (e) { toast(e.message); } setBusy(false); }}>Открыть вместе</button></div>;
}
const LEN = { 30: '30 минут', 60: '1 час', 120: '2 часа' };
function Window({ m, t, mine }) {
  const [slots, setSlots] = useState(null), [busy, setBusy] = useState(false), d = m.data, title = String(d.title || 'Встреча').slice(0, 100);
  const box = useRef();
  useEffect(() => { if (slots) box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [slots]);
  const look = async () => { setBusy(true); const my = await attempt(() => H.myTime()); if (my) setSlots(commonSlots(d, my, d.minutes, { from: Date.now() + 18e5 })); setBusy(false); };
  const pick = async (ms) => {
    setBusy(true);
    const item = { kind: 'event', title, start: new Date(ms).toISOString(), end: new Date(ms + d.minutes * 6e4).toISOString() };
    if (await attempt(async () => { await H.send(t.id, { t: 'card', item }); await saveItem(item); }, 'В календаре. Друг получил приглашение')) setSlots(null);
    setBusy(false);
  };
  return (
    <div className="b-card" ref={box}>
      <b>{`Общее окно: ${title}`}</b><span>{`${LEN[d.minutes] || `${d.minutes} мин`}, в ближайшую неделю`}</span>
      {mine ? <span>Отправлены только занятые часы, без названий</span>
        : !slots ? <><button className="btn red small" disabled={busy} onClick={look}>Найти общее время</button><span>Твой календарь останется на этом устройстве</span></>
          : slots.length ? <div className="slots">{slots.map((x) => <button key={x} className="btn small" disabled={busy} onClick={() => pick(x)}>{dayOf(x)}, {clock(x)}</button>)}</div>
            : <span>На этой неделе общего времени нет</span>}
    </div>
  );
}

function Composer({ t }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [plain, setPlain] = useState(false), [box, setBox] = useState(null), menu = usePop(), area = useRef();
  const item = useMemo(() => { if (text.length > 300 || text.includes('\n')) return null; const [x] = parseText(text); return x && (x.kind === 'event' || (x.kind === 'task' && x.date)) ? x : null; }, [text]);
  useEffect(() => { if (!text) setPlain(false); const el = area.current; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 180)}px`; }, [text]);
  const done = () => { setText(''); setBox(null); };
  const go_ = async (data, opt) => { setBusy(true); const ok = await attempt(() => H.send(t.id, data, opt)); if (ok) done(); setBusy(false); area.current?.focus(); };
  const submit = () => {
    const v = text.trim(); if (!v || busy) return;
    if (item && !plain) go_({ t: 'card', item: item.kind === 'event' ? { ...item, start: instant(item.start).toISOString(), end: instant(item.end).toISOString() } : item });
    else go_({ t: 'text', text: v.slice(0, 20000) });
  };
  const pick = (b) => { menu.close(); setBox(b); };
  return (
    <footer className="composer">
      <AnimatePresence>{item && (
        <motion.button className="cm-hint" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} onClick={() => setPlain(!plain)} aria-pressed={!plain}>
          {plain ? 'Уйдёт обычным текстом' : <><Ic n={item.kind === 'event' ? 'calendar' : 'done'} s={16} /> <b>{item.title}</b> · {whenText(item)}</>}<em>{plain ? 'Сделать делом' : 'Оставить текстом'}</em>
        </motion.button>
      )}</AnimatePresence>
      <div className="cm-row">
        <button className="icon-btn" aria-label="Что отправить" onClick={menu.toggle}><Ic n="plus" /></button>
        <textarea ref={area} rows={1} value={text} placeholder="Сообщение" aria-label="Сообщение" onChange={(e) => { setText(e.target.value); if (e.target.value && t.kind !== 'self') H.typing(t.id); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
        <button className="btn red small" disabled={!text.trim() || busy} onClick={submit}>Отправить</button>
      </div>
      <Popover anchor={menu.anchor} open={menu.open} onClose={menu.close} width={310}>
        <MenuItem icon="pages" onClick={() => pick('page')}>Страница <small>друг получит копию</small></MenuItem>
        {t.kind !== 'self' && <MenuItem icon="edit" onClick={() => pick('live')}>Править вместе <small>одна страница на всех</small></MenuItem>}
        {t.kind === 'dm' && <MenuItem icon="◫" onClick={() => pick('window')}>Общее окно <small>найти время на двоих</small></MenuItem>}
        <MenuItem icon="◷" onClick={() => pick('capsule')}>Капсула <small>откроется в выбранный день</small></MenuItem>
        {t.kind === 'dm' && <MenuItem icon="eye" onClick={() => pick('note')}>Записка в дыру <small>прочтут один раз</small></MenuItem>}
      </Popover>
      <PagePick open={box === 'page' || box === 'live'} live={box === 'live'} close={() => setBox(null)} t={t} />
      <CapsuleBox open={box === 'capsule'} close={() => setBox(null)} start={text} busy={busy} send={go_} self={t.kind === 'self'} />
      <NoteBox open={box === 'note'} close={() => setBox(null)} start={text} busy={busy} send={go_} />
      <WindowBox open={box === 'window'} close={() => setBox(null)} busy={busy} send={go_} />
    </footer>
  );
}

function PagePick({ open, live, close, t }) {
  const tree = useStore((s) => s.tree), [q, setQ] = useState(''), [busy, setBusy] = useState(null);
  const list = tree.filter((p) => !p.special && p.id !== 'system' && (!live || p.kind === 'page') && (p.title || '').toLowerCase().includes(q.toLowerCase())).slice(0, 40);
  const pick = async (p) => { setBusy(p.id); const lost = await attempt(() => (live ? inviteLive(t.id, p.id) : H.sendPage(t.id, p.id))); setBusy(null); if (lost !== null) { close(); if (typeof lost === 'number' && lost) toast(`Не поместилось файлов: ${lost}`); } };
  return <Modal open={open} onClose={close} width={480}><div className="modal-pad"><h2>{live ? 'Править вместе' : 'Отправить страницу'}<b className="colon">:</b></h2><p className="hint">{live ? 'Все в этом чате увидят страницу и правки друг друга сразу. Вложенные страницы и базы остаются только у тебя.' : 'Уйдёт копия со всем, что внутри: вложенными страницами, базами и картинками.'}</p>
    <input className="input" autoFocus aria-label="Найти страницу" placeholder="Найти страницу" value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="pick">{list.map((p) => <button key={p.id} disabled={!!busy} onClick={() => pick(p)}><span>{p.icon || '📄'}</span>{p.title || 'Без названия'}{busy === p.id && <em>Отправляю…</em>}</button>)}{!list.length && <p className="muted">Ничего не нашлось</p>}</div></div></Modal>;
}
function CapsuleBox({ open, close, start, busy, send, self }) {
  const [text, setText] = useState(''), [date, setDate] = useState(''), [time, setTime] = useState('09:00');
  const inDays = (n) => wallYmd(toWall(new Date(Date.now() + n * 864e5)));
  useEffect(() => { if (open) { setText(start); setDate(inDays(30)); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const opens = date && time ? instant(`${date}T${time}`).getTime() : 0;
  return <Modal open={open} onClose={close} width={480}><div className="modal-pad"><h2>Капсула<b className="colon">:</b></h2><p className="hint">{self ? 'До этого дня её не прочтёшь даже ты.' : 'До этого дня её не прочтёт никто, даже ты.'} Отменить нельзя.</p>
    <textarea className="input" rows={5} autoFocus aria-label="Текст капсулы" placeholder="Что должно дойти до будущего" value={text} onChange={(e) => setText(e.target.value)} />
    <div className="row-btns">{[[7, 'Через неделю'], [30, 'Через месяц'], [365, 'Через год']].map(([n, x]) => <button key={n} className={`btn small ${date === inDays(n) ? '' : 'ghost'}`} onClick={() => setDate(inDays(n))}>{x}</button>)}</div>
    <div className="two"><label>День<input className="input" type="date" min={inDays(0)} value={date} onChange={(e) => setDate(e.target.value)} /></label><label>Время<input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label></div>
    <div className="row-btns end"><button className="btn red" disabled={busy || !text.trim() || !(opens > Date.now())} onClick={() => send({ t: 'text', text: text.trim() }, { opens })}>Закрыть капсулу</button></div></div></Modal>;
}
function NoteBox({ open, close, start, busy, send }) {
  const [text, setText] = useState('');
  useEffect(() => { if (open) setText(start); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Modal open={open} onClose={close} width={460}><div className="modal-pad"><h2>Записка в дыру<b className="colon">:</b></h2><p className="hint">Прочтут один раз, и она исчезнет у вас обоих и с сервера. От снимка экрана это не защищает.</p>
    <textarea className="input" rows={4} autoFocus aria-label="Текст записки" value={text} onChange={(e) => setText(e.target.value)} />
    <div className="row-btns end"><button className="btn red" disabled={busy || !text.trim()} onClick={() => send({ t: 'text', text: text.trim() }, { burn: true })}>Отправить</button></div></div></Modal>;
}
function WindowBox({ open, close, busy, send }) {
  const [title, setTitle] = useState(''), [minutes, setMinutes] = useState(60);
  const go_ = async () => { const my = await attempt(() => H.myTime()); if (my) await send({ t: 'window', title: title.trim() || 'Встреча', minutes, ...my }); setTitle(''); };
  return <Modal open={open} onClose={close} width={460}><div className="modal-pad"><h2>Общее окно<b className="colon">:</b></h2><p className="hint">Студия сравнит два календаря на неделю вперёд, с 9 до 21. Друг получит твои занятые часы, но не названия событий.</p>
    <label>Для чего<input className="input" autoFocus placeholder="Встреча" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} /></label>
    <div className="seg" role="radiogroup" aria-label="Сколько времени">{Object.entries(LEN).map(([k, x]) => <button key={k} role="radio" aria-checked={minutes === Number(k)} className={minutes === Number(k) ? 'on' : ''} onClick={() => setMinutes(Number(k))}>{x}</button>)}</div>
    <div className="row-btns end"><button className="btn red" disabled={busy} onClick={go_}>Предложить</button></div></div></Modal>;
}

// ---------- people boxes ----------
function AddFriend({ open, close, me }) {
  const [q, setQ] = useState(''), [r, setR] = useState(null), [err, setErr] = useState('');
  useEffect(() => { if (open) { setQ(''); setR(null); setErr(''); } }, [open]);
  const find = async (e) => { e.preventDefault(); setR(null); try { setR(await H.findPerson(q)); setErr(''); } catch (x) { setErr(x.message); } };
  const ask = async () => { const f = await attempt(() => H.askFriend(r.user.id)); if (f !== null) { toast(f === true ? 'Готово' : 'Запрос отправлен'); close(); } };
  return <Modal open={open} onClose={close} width={440}><div className="modal-pad"><h2>Добавить друга<b className="colon">:</b></h2>
    <form className="filter-row" onSubmit={find}><input className="input" autoFocus placeholder="Ник друга" aria-label="Ник друга" value={q} onChange={(e) => setQ(e.target.value)} autoCapitalize="none" spellCheck={false} /><button className="btn small" disabled={!q.trim()}>Найти</button></form>
    {err && <p className="muted">{err}</p>}
    {r && <div className="pl-ask"><Avatar p={r.user} size={44} /><span><b>{r.user.name}</b><em>@{r.user.handle}{r.user.bio && ` · ${r.user.bio}`}</em></span>{r.user.id === me.id ? <em>Это ты</em> : r.friend ? <em>Уже в друзьях</em> : <button className="btn red small" onClick={ask}>Позвать</button>}</div>}
    <p className="hint">Твой ник: <b>@{me?.handle}</b>. Поиск работает только по точному нику.</p></div></Modal>;
}
function NewGroup({ open, close, friends }) {
  const [title, setTitle] = useState(''), [on, setOn] = useState([]);
  useEffect(() => { if (open) { setTitle(''); setOn([]); } }, [open]);
  const make = async () => { const id = await attempt(() => H.makeGroup(title.trim(), friends.filter((f) => on.includes(f.id)))); if (id) { close(); toChat(id); } };
  return <Modal open={open} onClose={close} width={440}><div className="modal-pad"><h2>Новая группа<b className="colon">:</b></h2>
    <input className="input" autoFocus placeholder="Название" aria-label="Название группы" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />
    <div className="pick">{friends.map((f) => <label key={f.id}><input type="checkbox" checked={on.includes(f.id)} onChange={() => setOn(on.includes(f.id) ? on.filter((x) => x !== f.id) : [...on, f.id])} /><Avatar p={f} size={28} />{f.name}</label>)}</div>
    <p className="hint">Состав задаётся один раз. Добавить людей позже пока нельзя.</p>
    <div className="row-btns end"><button className="btn red" disabled={!title.trim() || !on.length} onClick={make}>Создать</button></div></div></Modal>;
}
export function Posts({ list, mine, onDrop }) {
  return <div className="pick">{list.map((p) => <div key={p.id} className="post"><button onClick={() => store.set({ modal: `post:${p.id}` })}><span>{p.icon || '📄'}</span>{p.title}</button>{mine && <button className="btn ghost small" onClick={() => onDrop(p)}>Убрать</button>}</div>)}</div>;
}
function Person({ p, close, s, write }) {
  const [full, setFull] = useState(null), [code, setCode] = useState(''), [rep, setRep] = useState(null), friend = s.friends.some((f) => f.id === p?.id), isBlocked = s.blocked.some((f) => f.id === p?.id);
  useEffect(() => { setFull(null); setCode(''); setRep(null); if (p) { H.findPerson(p.handle).then(setFull).catch(() => {}); H.safety(p.pub).then(setCode); } }, [p?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const u = full?.user || p;
  return <Modal open={!!p} onClose={close} width={480}>{u && <div className="modal-pad">
    <div className="who"><Avatar p={u} size={72} /><div><h2>{u.name}</h2><span className="muted">@{u.handle}{u.status && ` · ${u.status}`}</span></div></div>
    {u.bio && <p className="who-bio">{u.bio}</p>}
    {/^https?:\/\//i.test(u.link) && <a className="who-link" href={u.link} target="_blank" rel="noreferrer noopener">{u.link.replace(/^https?:\/\//, '')}</a>}
    {full?.posts.length > 0 && <><h3>Витрина</h3><Posts list={full.posts} /></>}
    <h3>Код безопасности</h3><div className="code small-code">{code}</div><p className="hint">Сравните его при встрече или по телефону. Если совпал, вас никто не слушает посередине.</p>
    {rep != null ? <><textarea className="input" rows={3} autoFocus aria-label="Что случилось" placeholder="Что случилось? Можно вставить текст сообщения" value={rep} onChange={(e) => setRep(e.target.value)} /><div className="row-btns end"><button className="btn ghost small" onClick={() => setRep(null)}>Отмена</button><button className="btn red small" disabled={!rep.trim()} onClick={async () => { if (await attempt(() => H.report(u.id, rep), 'Жалоба отправлена владельцу сервера')) setRep(null); }}>Отправить жалобу</button></div></>
      : <div className="row-btns">{friend && <button className="btn red small" onClick={() => write(p)}>Написать</button>}
        {friend && <button className="btn ghost small" onClick={async () => { if (confirm(`Убрать ${u.name} из друзей?`)) { await attempt(() => H.removeFriend(u.id)); close(); } }}>Убрать из друзей</button>}
        <button className="btn ghost small" onClick={() => attempt(() => H.setBlocked(u.id, !isBlocked), isBlocked ? 'Разблокировано' : 'Заблокировано')}>{isBlocked ? 'Разблокировать' : 'Заблокировать'}</button>
        <button className="btn ghost small danger" onClick={() => setRep('')}>Пожаловаться</button></div>}
  </div>}</Modal>;
}
async function shrink(file) { // a small square, so the photo's location and other metadata never leave the device
  const img = new Image(), src = URL.createObjectURL(file);
  try { img.src = src; await img.decode(); } catch { throw new Error('Не удалось открыть фото'); } finally { URL.revokeObjectURL(src); }
  const c = Object.assign(document.createElement('canvas'), { width: 192, height: 192 }), n = Math.min(img.naturalWidth, img.naturalHeight), x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, 192, 192); x.drawImage(img, (img.naturalWidth - n) / 2, (img.naturalHeight - n) / 2, n, n, 0, 0, 192, 192);
  return c.toDataURL('image/jpeg', 0.86);
}
function MyProfile({ open, close, s }) {
  const [f, setF] = useState({}), [posts, setPosts] = useState([]), [bye, setBye] = useState(null), file = useRef();
  const loadPosts = () => H.findPerson(s.me.handle).then((r) => setPosts(r.posts)).catch(() => {});
  useEffect(() => { if (open) { const { name, bio, status, link, avatar } = s.me; setF({ name, bio, status, link, avatar }); setBye(null); loadPosts(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return <Modal open={open} onClose={close} width={500}><div className="modal-pad settings">
    <div className="who"><button className="who-pic" aria-label="Сменить фото" onClick={() => file.current.click()}><Avatar p={{ ...s.me, ...f }} size={72} /></button><div><h2>@{s.me?.handle}</h2><button className="btn ghost small" onClick={() => file.current.click()}>Сменить фото</button>{f.avatar && <button className="btn ghost small" onClick={() => setF({ ...f, avatar: '' })}>Убрать</button>}</div>
      <input ref={file} type="file" accept="image/*" hidden onChange={async (e) => { const x = e.target.files[0]; e.target.value = ''; if (x) { const avatar = await attempt(() => shrink(x)); if (avatar) setF((v) => ({ ...v, avatar })); } }} /></div>
    <label>Имя<input className="input" maxLength={40} value={f.name || ''} onChange={set('name')} /></label>
    <label>Статус<input className="input" maxLength={60} placeholder="Монтирую до вечера" value={f.status || ''} onChange={set('status')} /></label>
    <label>О себе<textarea className="input" rows={3} maxLength={300} value={f.bio || ''} onChange={set('bio')} /></label>
    <label>Ссылка<input className="input" placeholder="https://" value={f.link || ''} onChange={set('link')} /></label>
    <div className="row-btns end"><button className="btn red" onClick={async () => { if (await attempt(() => H.saveProfile(f), 'Сохранено')) close(); }}>Сохранить</button></div>
    <h3>Витрина</h3>{posts.length ? <Posts list={posts} mine onDrop={async (p) => { await attempt(() => H.dropPost(p.id)); loadPosts(); }} /> : <p className="hint">Страницы, которые видят и могут забрать себе друзья. Добавить: меню страницы → «Отправить другу».</p>}
    {s.blocked.length > 0 && <><h3>Заблокированы</h3><div className="pick">{s.blocked.map((p) => <div key={p.id} className="post"><span>@{p.handle}</span><button className="btn ghost small" onClick={() => attempt(() => H.setBlocked(p.id, false))}>Разблокировать</button></div>)}</div></>}
    <h3>Аккаунт</h3><p className="hint">{`Сервер: ${s.url}. Часы: ${zoneLabel(currentZone())}.`}</p>
    {bye == null ? <div className="row-btns"><button className="btn small" onClick={async () => { close(); await H.signOut(); }}>Выйти</button><button className="btn ghost small danger" onClick={() => setBye('')}>Удалить аккаунт</button></div>
      : <><p className="hint">С сервера удалятся профиль, твои сообщения, личные чаты и файлы. Вернуть их нельзя. Страницы в студии останутся.</p><input className="input" type="password" autoFocus autoComplete="current-password" placeholder="Пароль" aria-label="Пароль" value={bye} onChange={(e) => setBye(e.target.value)} /><div className="row-btns end"><button className="btn ghost small" onClick={() => setBye(null)}>Отмена</button><button className="btn red small" disabled={!bye} onClick={() => attempt(() => H.deleteAccount(bye), 'Аккаунт удалён').then((ok) => ok && close())}>Удалить навсегда</button></div></>}
  </div></Modal>;
}
