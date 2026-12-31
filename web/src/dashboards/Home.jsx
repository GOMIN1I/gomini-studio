import { weekdays, dayMonth, cap, isWord } from '../i18n.js';
import { Ic, act } from '../components/icons.jsx';
import { useState } from 'react';
import { api, go, useLive, useStore, store, openPeek } from '../api.js';
import { CoverArt } from '../components/ui.jsx';
import { Database } from '../components/db/Database.jsx';
import { fmtMoney, fmtSigned, greeting, fmtCompact } from '../util.js';
import { nowWall, wallYmd } from '../tz.js';

const WEEK = weekdays('long');

export default function Home() {
  const settings = useStore((s) => s.settings);
  const hubs = useStore((s) => s.hubs);
  const { data: money } = useLive(() => api.money(), []);
  const { data: st } = useLive(() => api.studio(), []);
  const { data: projects } = useLive(() => api.db('projects'), []);
  const d = nowWall();
  const day = settings.startedAt ? Math.round((Date.parse(wallYmd(d)) - Date.parse(settings.startedAt)) / 864e5) + 1 : null;
  const quest = projects?.rows?.find((r) => isWord('В работе', r.props.status));
  const qp = quest?.props.progress;
  const cur = settings.currency || '₽';

  return (
    <div className="home">
      <div className="hud-line">
        <span>{cap(WEEK[(d.getUTCDay() + 6) % 7])}, {dayMonth(d.getUTCDate(), d.getUTCMonth())}</span>
        {day > 0 && <span className="hud-red">{`День ${day} контента`}</span>}
        <span className="hud-dim">{greeting()}{settings.ownerName ? `, ${settings.ownerName}` : ''}</span>
      </div>

      <div className="signals">
        <div className="signal">
          <div className="sig-label"><Ic n="now" s={16} />Сейчас</div>
          <FocusText key={settings.focus || ''} value={settings.focus || ''} />
        </div>
        <div className="signal link" {...act(() => go('money'))}>
          <div className="sig-label"><Ic n="money" s={16} />Money signal</div>
          <div className="sig-big">{money ? fmtMoney(money.net, cur) : '—'}</div>
          <div className="sig-sub">за месяц, баланс {money ? fmtMoney(money.balance, cur) : '—'}</div>
        </div>
        <div className="signal link" {...act(() => go('studio'))}>
          <div className="sig-label"><Ic n="people" s={16} />Аудитория</div>
          <div className="sig-big">{st ? fmtCompact(st.totals.followers) : '—'}</div>
          <div className="sig-sub">{st ? `${fmtSigned(st.totals.followersD7)} за 7 дней, ${st.totals.published} публикаций` : ''}</div>
        </div>
        <div className="signal link" {...act(() => quest && openPeek(quest.id))}>
          <div className="sig-label"><Ic n="flag" s={16} />Main quest</div>
          <div className="sig-title">{quest ? `${quest.icon || ''} ${quest.title}` : 'Нет проекта в работе'}</div>
          {qp && <div className="sig-progress"><span><i style={{ width: `${qp.total ? (qp.done / qp.total) * 100 : 0}%` }} /></span><em>{qp.done}/{qp.total}</em></div>}
        </div>
      </div>

      <h2 className="section-h">Navigate<b>:</b></h2>
      <div className="hubs">
        {hubs.map((h, i) => (
          <button key={h.id} className="hub" onClick={() => go(h.id)}>
            <div className="hub-media"><CoverArt cover={h.cover} play /></div>
            <div className="hub-name"><span>{h.icon}</span>{h.title}</div>
          </button>
        ))}
      </div>

      <section className="home-section">
        <h2 className="section-h">Проекты<b>:</b></h2>
        <Database dbId="projects" viewId="gallery" />
      </section>
      <section className="home-section">
        <h2 className="section-h">Публикации<b>:</b></h2>
        <Database dbId="content" viewId="board" />
      </section>
      <section className="home-section">
        <h2 className="section-h">Ближайшие 7 дней<b>:</b></h2>
        <Database dbId="tasks" viewId="next7" />
      </section>
      <h2 className="section-h notes-h">Заметки<b>:</b></h2>
    </div>
  );
}

function FocusText({ value }) {
  const [v, setV] = useState(value);
  return (
    <textarea className="sig-focus" aria-label="Главное на этот период" value={v} rows={3} placeholder="Главное на этот период…"
      onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && api.setSettings({ focus: v }).then(() => store.set({ settings: { ...store.get().settings, focus: v } }))} />
  );
}
