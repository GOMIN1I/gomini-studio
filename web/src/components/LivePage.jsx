import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, refreshTree, toast } from '../api.js';
import { useHub } from '../hub.js';
import { colorOf, openRoom } from '../live.js';

const Editor = lazy(() => import('./Editor.jsx'));
const Dot = ({ name, id }) => <i className="lv-dot" title={name} style={{ background: colorOf(id) }}>{[...String(name || '?')][0].toUpperCase()}</i>;

/** The editor of a page that several people edit at once. */
export default function LivePage({ page, setPage, extVersion, extOrigin }) {
  const { thread, room: roomId } = page.props._live, hub = useHub(), inside = hub.status === 'in', [room, setRoom] = useState(null);
  useEffect(() => {
    if (!inside) return undefined;
    let gone = false, r;
    openRoom({ thread, room: roomId }).then((x) => { if (gone) x.close(); else { r = x; setRoom(x); } }).catch((e) => toast(e.message));
    return () => { gone = true; setRoom(null); if (r) setTimeout(() => r.close(), 0); }; // after the editor has let go of it
  }, [thread, roomId, inside]);
  const chat = hub.threads.find((t) => t.id === thread);
  const stop = async () => { if (!confirm('Страница останется у тебя, но правки друзей приходить перестанут. Отвязать?')) return; await api.update(page.id, { props: { _live: null } }); setPage((p) => ({ ...p, props: { ...p.props, _live: null } })); };
  if (!room) return <><div className="lv-bar"><span>{inside ? 'Открываю общую страницу…' : 'Это общая страница. Войди в аккаунт, чтобы править её вместе.'}</span>{!inside && <><button className="btn small" onClick={() => { location.hash = '#/people'; }}>Войти</button><button className="btn ghost small" onClick={stop}>Отвязать</button></>}</div>
    {!inside && <Suspense fallback={null}><Editor page={page} locked /></Suspense>}</>;
  return <Together key={roomId} {...{ page, setPage, room, thread, chat, stop, extVersion, extOrigin }} />;
}
function Together({ page, setPage, room, thread, chat, stop, extVersion, extOrigin }) {
  const s = useSyncExternalStore(room.subscribe, room.get), last = useRef({ title: page.title, icon: page.icon });
  // the title and the icon are shared too
  useEffect(() => {
    if (!s.ready) return undefined;
    const take = () => { const p = {}; for (const k of ['title', 'icon']) { const v = room.meta.get(k); if (typeof v === 'string' && v !== last.current[k]) { p[k] = v.slice(0, 300); last.current[k] = p[k]; } } if (Object.keys(p).length) { setPage((x) => ({ ...x, ...p })); api.update(page.id, p).then(refreshTree); } };
    take(); room.meta.observe(take); return () => room.meta.unobserve(take);
  }, [room, s.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (s.ready) for (const k of ['title', 'icon']) if ((page[k] || '') !== (last.current[k] || '')) { last.current[k] = page[k]; room.meta.set(k, page[k] || ''); } }, [page.title, page.icon, s.ready, room]); // eslint-disable-line react-hooks/exhaustive-deps
  const text = s.error || (!s.online ? 'Нет связи. Правки сохраняются здесь и дойдут позже' : s.people.length ? `Сейчас здесь: ${s.people.map((p) => p.name).join(', ')}` : `Общая с «${chat?.name || 'чатом'}»`);
  return (
    <>
      <div className="lv-bar" role="status"><b className={s.online ? 'on' : ''} aria-hidden="true" /><span>{text}</span>{s.people.map((p) => <Dot key={p.id} {...p} />)}
        {chat && <button className="btn ghost small" onClick={() => { location.hash = `#/people/${thread}`; }}>Чат</button>}<button className="btn ghost small" onClick={stop}>Отвязать</button></div>
      {s.ready ? <Suspense fallback={<div className="editor-loading" />}><Editor {...{ page, extVersion, extOrigin, room, thread }} /></Suspense> : <p className="muted">{s.error || 'Жду связь с сервером…'}</p>}
    </>
  );
}
