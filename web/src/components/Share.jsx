import { Ic } from './icons.jsx';
import { useEffect, useState } from 'react';
import { go, store, toast, useStore } from '../api.js';
import * as H from '../hub.js';
import { Avatar } from './People.jsx';
import { Modal } from './ui.jsx';

const close = () => store.set({ modal: null });
export const inviteLive = async (thread, id) => { const [{ shareLive }, { schema }] = await Promise.all([import('../live.js'), import('./Editor.jsx')]); await shareLive(thread, id, schema); };
const arg = (modal, kind) => (typeof modal === 'string' && modal.startsWith(`${kind}:`) ? modal.slice(kind.length + 1) : null);

/** Page menu → «Отправить другу» */
export function SharePage() {
  const id = arg(useStore((s) => s.modal), 'share'), s = H.useHub(), kind = useStore((x) => x.tree.find((t) => t.id === id)?.kind), [how, setHow] = useState('copy'), live = how === 'live' && kind === 'page', [busy, setBusy] = useState('');
  const run = async (key, fn, done) => { setBusy(key); try { const lost = await fn(); toast(lost ? `${done}. Не поместилось файлов: ${lost}` : done); close(); } catch (e) { toast(e.message); } finally { setBusy(''); } };
  const groups = s.threads.filter((t) => t.kind === 'group');
  return (
    <Modal open={!!id} onClose={close} width={460}><div className="modal-pad">
      <h2>Поделиться страницей<b className="colon">:</b></h2>
      {s.status !== 'in' ? <><p className="muted">Чтобы передать страницу другу, нужен аккаунт. Без него можно сохранить файл .gomini через «Экспорт».</p><div className="row-btns"><button className="btn red" onClick={() => { close(); location.hash = '#/people'; }}>Создать аккаунт</button></div></>
        : <>
          {kind === 'page' && <div className="seg" role="radiogroup" aria-label="Как поделиться">{[['copy', 'Отправить копию'], ['live', 'Править вместе']].map(([v, t]) => <button key={v} role="radio" aria-checked={how === v} className={how === v ? 'on' : ''} onClick={() => setHow(v)}>{t}</button>)}</div>}
          <p className="hint">{live ? 'Одна страница на всех: правки видны сразу, без связи они дойдут позже. Базы и вложенные страницы остаются только у тебя.' : 'Друг получит копию со всем, что внутри. Сервер её не прочтёт.'}</p>
          <div className="pick">
            {s.friends.map((f) => <button key={f.id} disabled={!!busy} onClick={() => run(f.id, async () => (live ? inviteLive(await H.openChat(f), id) : H.sendPage(await H.openChat(f), id)), live ? `Приглашение у ${f.name}` : `Отправлено: ${f.name}`)}><Avatar p={f} size={28} />{f.name}{busy === f.id && <em>Отправляю…</em>}</button>)}
            {groups.map((t) => <button key={t.id} disabled={!!busy} onClick={() => run(t.id, () => (live ? inviteLive(t.id, id) : H.sendPage(t.id, id)), live ? `Приглашение в «${t.name}»` : `Отправлено: ${t.name}`)}><span><Ic n="people" /></span>{t.name}{busy === t.id && <em>Отправляю…</em>}</button>)}
            {!s.friends.length && !groups.length && <p className="muted">Сначала добавь друга в разделе «Люди».</p>}
          </div>
          {!live && <><h3>Витрина</h3>
          <p className="hint">Страница появится в твоём профиле, и друзья смогут её забрать. В отличие от сообщений, на сервере она хранится открыто.</p>
          <div className="row-btns"><button className="btn small" disabled={!!busy} onClick={() => run('post', () => H.publish(id), 'Теперь на витрине')}>{busy === 'post' ? 'Выставляю…' : 'Выставить на витрину'}</button></div></>}
        </>}
    </div></Modal>
  );
}

export function Showcase() {
  const id = arg(useStore((s) => s.modal), 'post'), me = H.useHub().me, [post, setPost] = useState(null), [text, setText] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    setPost(null); if (!id) return;
    H.getPost(id).then(async (p) => { const { textOf } = await import('../exporter.js'); let t = p.excerpt; try { t = textOf(p.doc.pages[0]); } catch { /* the excerpt is enough */ } setText(t); setPost(p); }).catch((e) => { toast(e.message); close(); });
  }, [id]);
  const take = async () => { setBusy(true); try { const page = await H.takePost(id); close(); toast('Страница теперь у тебя'); go(page); } catch (e) { toast(e.message); } finally { setBusy(false); } };
  return <Modal open={!!id} onClose={close} width={640}><div className="modal-pad">{!post ? <p className="muted">Открываю…</p> : <><h2>{post.icon} {post.title}</h2><div className="post-text">{text || 'Внутри база или файлы. Забери страницу себе, чтобы посмотреть.'}</div>{post.user !== me?.id && <div className="row-btns end"><button className="btn red" disabled={busy} onClick={take}>{busy ? 'Забираю…' : 'Забрать себе'}</button></div>}</>}</div></Modal>;
}
