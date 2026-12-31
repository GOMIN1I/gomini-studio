import { tr } from '../i18n.js';
import { act } from '../components/icons.jsx';
import { useState } from 'react';
import { motion } from 'motion/react';
import { api, useLive, openPeek, toast, store } from '../api.js';
import { Chip } from '../components/ui.jsx';
import { AreaChart, HBars, Sparkline, GroupedBars } from '../components/charts.jsx';
import { fmtCompact, fmtInt, fmtSigned, fmtDate, PLATFORM_ICON } from '../util.js';

export default function Studio() {
  const { data, reload } = useLive(() => api.studio(), []);
  const [syncing, setSyncing] = useState(false);
  const [range, setRange] = useState(90);
  if (!data) return <div className="dash-skeleton" />;
  const t = data.totals;
  const series = data.followersSeries.slice(-range);

  const runSync = async () => {
    setSyncing(true);
    try {
      const r = await api.sync();
      const ok = r.log.filter((l) => l.ok).length, bad = r.log.filter((l) => !l.ok).length;
      toast(r.log.length ? `Обновлено: ${ok}${bad ? `, ошибок: ${bad}` : ''}` : 'Нет каналов со ссылками для обновления');
      reload();
    } catch (e) { toast('Ошибка: ' + e.message); } finally { setSyncing(false); }
  };

  const tiles = [
    ['Подписчики', t.followers, `${fmtSigned(t.followersD7)} за 7 дней`, fmtCompact],
    ['Просмотры каналов', t.channelViews, 'по данным площадок', fmtCompact],
    ['Просмотры роликов', t.contentViews, 'из базы «Контент»', fmtCompact],
    ['Опубликовано', t.published, `${t.publishedThisWeek} на этой неделе`, fmtInt],
    ['В работе', t.inProgress, `${t.ideas} идей в запасе`, fmtInt],
  ];
  const errors = data.lastSyncLog.filter((l) => !l.ok);

  return (
    <div className="studio">
      <div className="tiles">
        {tiles.map(([label, v, sub, f], i) => (
          <motion.div key={label} className="tile">
            <div className="tile-label">{label}</div>
            <div className="tile-num">{f(v)}</div>
            <div className="tile-sub">{sub}</div>
          </motion.div>
        ))}
      </div>

      <motion.div className="panel sync-panel">
        <div>
          <div className="panel-h">Автообновление статистики</div>
          <div className="muted small">
            {data.lastSync ? `Последнее обновление: ${fmtDate(data.lastSync)}` : 'Ещё не обновлялось'}. YouTube {data.hasYoutubeKey ? 'подключён по ключу' : 'ждёт ключ из настроек'}. Telegram и TikTok берутся с публичных страниц, Instagram вручную или через Claude.
          </div>
          {errors.length > 0 && <div className="sync-errors">{errors.slice(0, 4).map((e, i) => <span key={i}>{tr(e.title)}: {tr(e.error)}</span>)}</div>}
        </div>
        <div className="row-btns">
          {!data.hasYoutubeKey && <button className="btn ghost small" onClick={() => store.set({ modal: 'settings' })}>Добавить ключ YouTube</button>}
          <button className="btn red" onClick={runSync} disabled={syncing}>{syncing ? 'Обновляю…' : 'Обновить сейчас'}</button>
        </div>
      </motion.div>

      <motion.div className="panel">
        <div className="panel-head">
          <div className="panel-h">Рост подписчиков <span className="muted">все каналы</span></div>
          <div className="seg small">{[30, 90].map((r) => <button key={r} className={range === r ? 'on' : ''} onClick={() => setRange(r)}>{`${r} дней`}</button>)}</div>
        </div>
        <AreaChart data={series} label="Подписчики по дням" empty="Впиши подписчиков в таблицу ниже или нажми «Обновить» — график начнёт расти с сегодняшнего дня" />
      </motion.div>

      <motion.div className="panel">
        <div className="panel-head"><div className="panel-h">Каналы</div><div className="muted small">Числа можно править прямо здесь — история сохраняется каждый день</div></div>
        <div className="ch-table">
          <div className="ch-row ch-headrow"><span>Канал</span><span>Подписчики</span><span>7 дней</span><span>Динамика</span><span>Просмотры</span><span>Ссылка</span></div>
          {data.channels.map((c, i) => (
            <motion.div key={c.id} className={`ch-row ${c.followers == null ? 'dim' : ''}`} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.3 + i * 0.025 }}>
              <span className="ch-name" {...act(() => openPeek(c.id))}><i className={`plat plat-${(c.platform || '').replace(/\s/g, '')}`}>{PLATFORM_ICON[c.platform] || '•'}</i>{c.title}</span>
              <NumCell value={c.followers} onSave={(v) => api.update(c.id, { props: { followers: v } })} />
              <span className={`delta ${c.d7 > 0 ? 'up' : c.d7 < 0 ? 'down' : ''}`}>{c.d7 ? fmtSigned(c.d7) : '—'}</span>
              <span><Sparkline values={c.spark} /></span>
              <NumCell value={c.views} onSave={(v) => api.update(c.id, { props: { views: v } })} />
              <UrlCell value={c.url} onSave={(v) => api.update(c.id, { props: { url: v } })} />
            </motion.div>
          ))}
        </div>
      </motion.div>

      <div className="two-col">
        <motion.div className="panel">
          <div className="panel-h">По платформам</div>
          <HBars items={Object.entries(data.byPlatform).sort((a, b) => b[1] - a[1]).map(([name, value]) => ({ name, value }))} format={fmtCompact} empty="Нет данных о подписчиках" />
        </motion.div>
        <motion.div className="panel">
          <div className="panel-h">По брендам</div>
          <HBars items={Object.entries(data.byBrand).sort((a, b) => b[1] - a[1]).map(([name, value]) => ({ name, value }))} format={fmtCompact} empty="Нет данных о подписчиках" />
        </motion.div>
      </div>

      <div className="two-col">
        <motion.div className="panel">
          <div className="panel-h">Ритм публикаций <span className="muted">за 12 недель</span></div>
          <GroupedBars data={data.weeks.map((w) => ({ label: w.to.slice(8) + '.' + w.to.slice(5, 7), full: `${w.from.slice(5)} – ${w.to.slice(5)}`, count: w.count }))}
            series={[{ key: 'count', name: 'Публикации', color: 'var(--red)' }]} height={180} />
        </motion.div>
        <motion.div className="panel">
          <div className="panel-h">Пайплайн</div>
          <HBars items={Object.entries(data.stages).map(([name, value]) => ({ name: tr(name), value, color: 'var(--paper-3)' }))} empty="Контента пока нет" />
          {data.upcoming.length > 0 && <div className="upcoming">{data.upcoming.map((u) => <div key={u.id} {...act(() => openPeek(u.id))}><span>{fmtDate(u.date)}</span>{u.icon} {u.title}<Chip color="gray">{u.stage}</Chip></div>)}</div>}
        </motion.div>
      </div>

      <motion.div className="panel">
        <div className="panel-h">Топ контента</div>
        {data.top.length ? (
          <div className="top-list">
            {data.top.map((c, i) => (
              <div key={c.id} className="top-row" {...act(() => openPeek(c.id))}>
                <span className="rank">{String(i + 1).padStart(2, '0')}</span>
                <span className="top-title">{c.icon} {c.title}<em>{(c.platform || []).join(', ')}{c.date ? ', ' + fmtDate(c.date, false) : ''}</em></span>
                <span className="top-views"><b>{fmtCompact(c.views)}</b> просм.</span>
                <span className="top-er">{c.er != null ? `${(c.er * 100).toFixed(1)}% ER` : ''}</span>
              </div>
            ))}
          </div>
        ) : <div className="chart-empty small">Добавь ссылки на опубликованные ролики в базе «Контент» — просмотры подтянутся сами (YouTube, Telegram, TikTok) или впиши их вручную</div>}
      </motion.div>
      <h2 className="section-h notes-h">Заметки<b>:</b></h2>
    </div>
  );
}

function NumCell({ value, onSave }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState('');
  if (edit) return <input className="cell-input num" autoFocus type="number" value={v} onChange={(e) => setV(e.target.value)}
    onBlur={() => { setEdit(false); if (v !== '' && Number(v) !== value) onSave(Number(v)); }} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />;
  return <span className="num-cell" {...act(() => { setV(value ?? ''); setEdit(true); })}>{value == null ? <em>вписать</em> : fmtInt(value)}</span>;
}
function UrlCell({ value, onSave }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState('');
  if (edit) return <input className="cell-input" autoFocus value={v} aria-label="Ссылка" placeholder="https://…" onChange={(e) => setV(e.target.value)}
    onBlur={() => { setEdit(false); if (v !== (value || '')) onSave(v.trim()); }} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />;
  return <span className="url-cell" {...act(() => { setV(value || ''); setEdit(true); })}>{value ? value.replace(/^https?:\/\/(www\.)?/, '').slice(0, 26) : <em>+ ссылка</em>}</span>;
}
