import { Ic, act } from '../icons.jsx';
import { useEffect, useMemo, useState } from 'react';
import { api, onEvent, openPeek, store } from '../../api.js';
import { celebrate } from '../../fx.js';
import { Chip, Popover, usePop, UploadButton } from '../ui.jsx';
import { COLORS, fmtDate, fmtInt, fmtMoney, optColor, isVideo, isAudio, isImage, todayStr } from '../../util.js';
import { instant, toWall } from '../../tz.js';

// ---------- relation title cache ----------
const relCache = new Map();
const relSubs = new Set();
async function loadRel(dbId) {
  try {
    const d = await api.db(dbId);
    relCache.set(dbId, d.rows.map((r) => ({ id: r.id, title: r.title, icon: r.icon })));
    relSubs.forEach((f) => f());
  } catch {}
}
onEvent(() => { for (const k of relCache.keys()) loadRel(k); });
export function useRelRows(dbId) {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((x) => x + 1);
    relSubs.add(f);
    if (dbId && !relCache.has(dbId)) { relCache.set(dbId, []); loadRel(dbId); }
    return () => relSubs.delete(f);
  }, [dbId]);
  return relCache.get(dbId) || [];
}

// ---------- display ----------
export function PropDisplay({ prop, value, compact = false }) {
  const cur = store.get().settings?.currency || '₽';
  const rel = useRelRows(prop.type === 'relation' ? prop.db : null);
  const empty = value == null || value === '' || (Array.isArray(value) && !value.length);
  if (prop.type === 'checkbox') return <span className={`check ${value ? 'on' : ''}`}>{value ? <Ic n="check" s={14} /> : null}</span>;
  if (prop.type === 'progress') {
    const pct = value?.total ? Math.round((value.done / value.total) * 100) : 0;
    return <span className="progress"><span className="bar"><i style={{ width: pct + '%' }} /></span><em>{value?.total ? `${value.done}/${value.total}` : '—'}</em></span>;
  }
  if (empty) return <span className="empty">{compact ? '' : 'Пусто'}</span>;
  switch (prop.type) {
    case 'select': return <Chip color={optColor(prop, value)}>{value}</Chip>;
    case 'multi_select': return <span className="chips">{value.map((v) => <Chip key={v} color={optColor(prop, v)}>{v}</Chip>)}</span>;
    case 'number': return <span className="num">{prop.format === 'money' ? fmtMoney(value, cur) : prop.format === 'percent' ? `${value}%` : fmtInt(value)}</span>;
    case 'date': return <span className={`date ${value.slice(0, 10) < todayStr() ? 'past' : ''}`}>{fmtDate(value)}</span>;
    case 'url': return <a className="url" href={value} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{value.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)}</a>;
    case 'relation': return (
      <span className="chips">{value.map((id) => {
        const r = rel.find((x) => x.id === id);
        return <span key={id} className="rel" {...act((e) => { e.stopPropagation(); openPeek(id); })}>{r?.icon || <Ic n="out" s={14} />} {r?.title || '…'}</span>;
      })}</span>
    );
    case 'files': return <span className="files-mini">{value.slice(0, 4).map((f) => <MediaThumb key={f.url} file={f} />)}{value.length > 4 && <em>+{value.length - 4}</em>}</span>;
    default: return <span className="text">{String(value)}</span>;
  }
}

export function MediaThumb({ file, big = false }) {
  const [open, setOpen] = useState(false);
  const u = file.url;
  return (
    <>
      <span className={`thumb ${big ? 'big' : ''}`} {...act((e) => { e.stopPropagation(); setOpen(true); })} title={file.name} aria-label={`Открыть ${file.name || 'файл'}`}>
        {isVideo(u) ? <video src={u} muted preload="metadata" /> : isImage(u) ? <img src={u} alt="" /> : <Ic n={isAudio(u) ? 'sound' : 'files'} />}
        {isVideo(u) && <i className="play"><Ic n="play" s={14} /></i>}
      </span>
      {open && <Lightbox file={file} onClose={() => setOpen(false)} />}
    </>
  );
}

export function Lightbox({ file, onClose }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, []);
  const u = file.url;
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={file.name || 'Файл'}>
      <button className="lb-out" aria-label="Закрыть" onClick={onClose} />
      <button className="lb-x" aria-label="Закрыть" autoFocus onClick={onClose}><Ic n="x" s={22} /></button>
      <div className="lb-inner">
        {isVideo(u) ? <video src={u} controls autoPlay playsInline /> : isAudio(u) ? <audio src={u} controls autoPlay /> : isImage(u) ? <img src={u} alt="" /> : <a href={u} target="_blank" rel="noreferrer">{`Открыть ${file.name}`}</a>}
        <div className="lb-cap">{file.name} <a href={u} download>Скачать</a></div>
      </div>
    </div>
  );
}

// ---------- editor ----------
export function PropEditor({ prop, value, onChange, onSchema, schema, children, className = '' }) {
  const pop = usePop();
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const inline = ['text', 'url', 'number'].includes(prop.type);

  if (prop.type === 'checkbox') return <span role="checkbox" aria-checked={!!value} aria-label={prop.name} tabIndex={0} onKeyDown={(e) => { if (e.key === ' ') { e.preventDefault(); onChange(!value); } }} className={`prop-edit ${className}`} onClick={(e) => { e.stopPropagation(); if (!value) celebrate(e.currentTarget.getBoundingClientRect(), { small: true }); onChange(!value); }}><PropDisplay prop={prop} value={value} /></span>;
  if (prop.type === 'progress') return <span className={`prop-edit ro ${className}`}><PropDisplay prop={prop} value={value} /></span>;

  if (inline) {
    if (editing) {
      return (
        <input className={`cell-input ${className}`} autoFocus type={prop.type === 'number' ? 'number' : 'text'} value={draft}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => { setEditing(false); const v = prop.type === 'number' ? (draft === '' ? null : Number(draft)) : draft; if (v !== value) onChange(v); }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setEditing(false); } }} />
      );
    }
    return <span className={`prop-edit ${className}`} {...act((e) => { e.stopPropagation(); setDraft(value ?? ''); setEditing(true); })} aria-label={prop.name}>{children || <PropDisplay prop={prop} value={value} />}</span>;
  }

  return (
    <>
      <span className={`prop-edit ${className}`} {...act((e) => { e.stopPropagation(); pop.toggle(e); })}>{children || <PropDisplay prop={prop} value={value} />}</span>
      <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={prop.type === 'files' ? 340 : 280}>
        {pop.open && <EditorBody prop={prop} value={value} onChange={onChange} onSchema={onSchema} schema={schema} close={pop.close} />}
      </Popover>
    </>
  );
}

function EditorBody({ prop, value, onChange, onSchema, schema, close }) {
  const [q, setQ] = useState('');
  if (prop.type === 'select' || prop.type === 'multi_select') {
    const multi = prop.type === 'multi_select';
    const cur = multi ? value || [] : value;
    const opts = prop.options.filter((o) => o.name.toLowerCase().includes(q.toLowerCase()));
    const exists = prop.options.some((o) => o.name.toLowerCase() === q.trim().toLowerCase());
    const pick = (name) => {
      if (multi) onChange(cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name]);
      else { onChange(cur === name ? null : name); close(); }
    };
    const create = () => {
      const name = q.trim();
      if (!name) return;
      const opt = { id: name, name, color: COLORS[(prop.options.length + 3) % COLORS.length] };
      onSchema?.(schema.map((p) => (p.id === prop.id ? { ...p, options: [...p.options, opt] } : p)));
      pick(name); setQ('');
    };
    return (
      <div className="pe-select">
        <input className="input" autoFocus aria-label="Найти или создать вариант" placeholder="Найти или создать…" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { if (opts[0] && !(!exists && q.trim())) pick(opts[0].name); else create(); } }} />
        <div className="pe-list">
          {opts.map((o) => (
            <button key={o.id} className={`pe-opt ${(multi ? cur.includes(o.name) : cur === o.name) ? 'on' : ''}`} onClick={() => pick(o.name)}>
              <Chip color={o.color}>{o.name}</Chip>
              {(multi ? cur.includes(o.name) : cur === o.name) && <span className="tick"><Ic n="check" s={16} /></span>}
            </button>
          ))}
          {q.trim() && !exists && <button className="pe-opt create" onClick={create}>+ Создать <Chip color="gray">{q.trim()}</Chip></button>}
        </div>
      </div>
    );
  }
  if (prop.type === 'date') {
    const hasTime = value && value.length > 10;
    const wall = hasTime ? toWall(instant(value)).toISOString() : ''; // date and time on the studio clock
    const d = (wall || value || '').slice(0, 10);
    const time = wall.slice(11, 16);
    const setDate = (date, t = time) => onChange(date ? (t ? instant(`${date}T${t}`).toISOString() : date) : null);
    return (
      <div className="pe-date">
        <input className="input" type="date" value={d} onChange={(e) => setDate(e.target.value)} autoFocus />
        <input className="input" type="time" value={time} onChange={(e) => setDate(d || todayStr(), e.target.value)} />
        <div className="row-btns">
          <button className="btn ghost small" onClick={() => setDate(todayStr())}>Сегодня</button>
          <button className="btn ghost small" onClick={() => { onChange(null); close(); }}>Очистить</button>
        </div>
      </div>
    );
  }
  if (prop.type === 'relation') return <RelationPicker prop={prop} value={value || []} onChange={onChange} />;
  if (prop.type === 'files') {
    const list = value || [];
    return (
      <div className="pe-files">
        <div className="pe-files-grid">
          {list.map((f) => (
            <div key={f.url} className="pf">
              <MediaThumb file={f} big />
              <button className="x" aria-label={`Убрать ${f.name || 'файл'}`} onClick={() => onChange(list.filter((x) => x.url !== f.url))}><Ic n="x" s={12} /></button>
            </div>
          ))}
        </div>
        <UploadButton accept="image/*,video/*,audio/*,application/pdf" multiple className="btn small"
          onUploaded={(r, f) => { list.push({ url: r.url, name: f.name }); onChange([...list]); }}>+ Загрузить файлы</UploadButton>
      </div>
    );
  }
  return null;
}

function RelationPicker({ prop, value, onChange }) {
  const rows = useRelRows(prop.db);
  const [q, setQ] = useState('');
  const list = useMemo(() => rows.filter((r) => r.title.toLowerCase().includes(q.toLowerCase())).slice(0, 60), [rows, q]);
  return (
    <div className="pe-select">
      <input className="input" autoFocus aria-label="Найти запись" placeholder="Найти…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pe-list">
        {list.map((r) => (
          <button key={r.id} className={`pe-opt ${value.includes(r.id) ? 'on' : ''}`} onClick={() => onChange(value.includes(r.id) ? value.filter((x) => x !== r.id) : [...value, r.id])}>
            <span>{r.icon} {r.title || 'Без названия'}</span>{value.includes(r.id) && <span className="tick"><Ic n="check" s={16} /></span>}
          </button>
        ))}
        {q && <button className="pe-opt create" onClick={async () => { const p = await api.create({ db_id: prop.db, title: q }); onChange([...value, p.id]); setQ(''); }}>{`+ Создать «${q}»`}</button>}
      </div>
    </div>
  );
}
