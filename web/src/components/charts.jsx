import { locale } from '../i18n.js';
import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';

function useWidth() {
  const ref = useRef();
  const [w, setW] = useState(600);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const niceMax = (v) => {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
};
const short = (v) => (Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(1).replace('.0', '') + 'M' : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(1).replace('.0', '') + 'K' : String(Math.round(v)));
const dShort = (d) => { const [, m, day] = d.split('-'); return `${Number(day)}.${m}`; };

// Single-series area over time with crosshair tooltip
export function AreaChart({ data, height = 220, format = (v) => Math.round(v).toLocaleString(locale()), label = '', empty = 'Данных пока нет' }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const pts = data.map((d, i) => ({ ...d, i })).filter((d) => d.value != null);
  const pad = { l: 44, r: 12, t: 14, b: 26 };
  const iw = Math.max(10, w - pad.l - pad.r), ih = height - pad.t - pad.b;
  if (pts.length < 1) return <div ref={ref} className="chart-empty" style={{ height }}>{empty}</div>;
  const max = niceMax(Math.max(...pts.map((p) => p.value)) * 1.08);
  const x = (i) => pad.l + (data.length <= 1 ? iw / 2 : (i / (data.length - 1)) * iw);
  const y = (v) => pad.t + ih - (v / max) * ih;
  const line = pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  const area = `${line}L${x(pts[pts.length - 1].i)},${pad.t + ih}L${x(pts[0].i)},${pad.t + ih}Z`;
  const ticks = [0, max / 2, max];
  const xt = [0, Math.floor((data.length - 1) / 2), data.length - 1];
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left - pad.l) / iw) * (data.length - 1));
    const near = pts.reduce((a, p) => (Math.abs(p.i - i) < Math.abs(a.i - i) ? p : a), pts[0]);
    setHover(near);
  };
  return (
    <div ref={ref} className="chart" style={{ height }}>
      <svg width={w} height={height} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label={label}>
        <defs>
          <linearGradient id="areaFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--red)" stopOpacity="0.32" />
            <stop offset="1" stopColor="var(--red)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.l - 8} y={y(t) + 4} className="axis" textAnchor="end">{short(t)}</text>
          </g>
        ))}
        {xt.map((i) => <text key={i} x={x(i)} y={height - 6} className="axis" textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'}>{dShort(data[i].date)}</text>)}
        <motion.path d={area} fill="url(#areaFill)" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8 }} />
        <motion.path d={line} fill="none" stroke="var(--red)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
          initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.2, ease: [0.16, 1, 0.3, 1] }} />
        {pts.length === 1 && <circle cx={x(pts[0].i)} cy={y(pts[0].value)} r="4.5" fill="var(--red)" stroke="var(--ground)" strokeWidth="2" />}
        {hover && (
          <g>
            <line x1={x(hover.i)} x2={x(hover.i)} y1={pad.t} y2={pad.t + ih} className="cross" />
            <circle cx={x(hover.i)} cy={y(hover.value)} r="5" fill="var(--red)" stroke="var(--ground)" strokeWidth="2" />
          </g>
        )}
      </svg>
      {hover && (
        <div className="tip" style={{ left: Math.min(Math.max(x(hover.i), 70), w - 70), top: y(hover.value) - 12 }}>
          <b>{format(hover.value)}</b><span>{dShort(hover.date)}</span>
        </div>
      )}
    </div>
  );
}

// Grouped bars (two series) with legend + tooltip
export function GroupedBars({ data, series, height = 230, format = (v) => Math.round(v).toLocaleString(locale()) }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const pad = { l: 52, r: 8, t: 12, b: 26 };
  const iw = Math.max(10, w - pad.l - pad.r), ih = height - pad.t - pad.b;
  const max = niceMax(Math.max(1, ...data.flatMap((d) => series.map((s) => d[s.key] || 0))) * 1.05);
  const gw = iw / data.length;
  const bw = Math.max(3, Math.min(18, (gw - 8) / series.length - 2));
  const y = (v) => pad.t + ih - (v / max) * ih;
  return (
    <div ref={ref} className="chart" style={{ height: height + 28 }}>
      {series.length > 1 && <div className="legend">{series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.name}</span>)}</div>}
      <svg width={w} height={height} onMouseLeave={() => setHover(null)}>
        {[0, max / 2, max].map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.l - 8} y={y(t) + 4} className="axis" textAnchor="end">{short(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const gx = pad.l + i * gw + (gw - (bw + 2) * series.length) / 2;
          return (
            <g key={d.label} onMouseEnter={() => setHover(i)}>
              <rect x={pad.l + i * gw} y={pad.t} width={gw} height={ih} fill="transparent" />
              {hover === i && <rect x={pad.l + i * gw + 2} y={pad.t} width={gw - 4} height={ih} className="hover-band" rx="6" />}
              {series.map((s, k) => {
                const v = d[s.key] || 0;
                const h = Math.max(v ? 2 : 0, (v / max) * ih);
                return (
                  <motion.rect key={s.key} x={gx + k * (bw + 2)} width={bw} rx={Math.min(4, bw / 2)} fill={s.color}
                    initial={{ y: pad.t + ih, height: 0 }} animate={{ y: pad.t + ih - h, height: h }}
                    transition={{ duration: 0.7, delay: i * 0.03, ease: [0.16, 1, 0.3, 1] }} />
                );
              })}
              <text x={pad.l + i * gw + gw / 2} y={height - 6} className="axis" textAnchor="middle">{d.label}</text>
            </g>
          );
        })}
      </svg>
      {hover != null && (
        <div className="tip" style={{ left: Math.min(Math.max(pad.l + hover * gw + gw / 2, 80), w - 80), top: 40 }}>
          <span>{data[hover].full || data[hover].label}</span>
          {series.map((s) => <b key={s.key}><i style={{ background: s.color }} />{s.name}: {format(data[hover][s.key] || 0)}</b>)}
        </div>
      )}
    </div>
  );
}

// Horizontal magnitude bars (single hue)
export function HBars({ items, format = (v) => Math.round(v).toLocaleString(locale()), empty = 'Пока пусто' }) {
  if (!items.length) return <div className="chart-empty small">{empty}</div>;
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <div className="hbars">
      {items.map((it, i) => (
        <div key={it.name} className="hbar" title={`${it.name}: ${format(it.value)}`}>
          <span className="hb-name">{it.name}</span>
          <span className="hb-track"><i style={{ background: it.color || 'var(--red)', width: `${(it.value / max) * 100}%` }} /></span>
          <span className="hb-val">{format(it.value)}</span>
        </div>
      ))}
    </div>
  );
}

export function Sparkline({ values, width = 90, height = 26 }) {
  const v = values.filter((x) => x != null);
  if (v.length < 2) return <svg width={width} height={height} />;
  const min = Math.min(...v), max = Math.max(...v);
  const span = max - min || 1;
  const d = v.map((x, i) => `${i ? 'L' : 'M'}${((i / (v.length - 1)) * (width - 4) + 2).toFixed(1)},${(height - 3 - ((x - min) / span) * (height - 6)).toFixed(1)}`).join('');
  return <svg width={width} height={height} className="spark"><path d={d} fill="none" stroke="var(--red)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
