import { useEffect, useRef, useState } from 'react';
import { hex, hexToHsv, hsvToHex } from '../pagestyle.js';

/** Any shade at all. Never takes the focus unless the person types a code, so a selection in the editor survives. */
export default function ColorPicker({ value, onChange, presets = [], field = true }) {
  const cur = hex(value), [hsv, setHsv] = useState(() => hexToHsv(cur || presets[0] || '#b8213f')), [text, setText] = useState(cur || '');
  const last = useRef(cur);
  useEffect(() => { if (cur && cur !== last.current) { setHsv(hexToHsv(cur)); } last.current = cur; setText(cur || ''); }, [cur]);
  const put = (n) => { setHsv(n); const h = hsvToHex(...n); last.current = h; onChange(h); };
  const drag = (fn) => (e) => {
    e.preventDefault(); const el = e.currentTarget, r = el.getBoundingClientRect(); el.setPointerCapture(e.pointerId);
    const at = (x) => fn(Math.min(1, Math.max(0, (x.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (x.clientY - r.top) / r.height)));
    at(e); el.onpointermove = at; el.onpointerup = el.onpointercancel = () => { el.onpointermove = null; };
  };
  const step = (i, max, d) => (e) => { const k = { ArrowLeft: -d, ArrowDown: -d, ArrowRight: d, ArrowUp: d }[e.key]; if (!k) return; e.preventDefault(); const n = [...hsv]; n[i] = Math.min(max, Math.max(0, n[i] + k)); put(n); };
  return (
    <div className="cpick" onMouseDown={(e) => { if (e.target.tagName !== 'INPUT') e.preventDefault(); }}>
      {presets.length > 0 && <div className="cp-sw">{presets.map((p) => <button key={p} type="button" aria-label={p} aria-pressed={p === cur} className={p === cur ? 'on' : ''} style={{ background: p }} onClick={() => onChange(p)} />)}</div>}
      <div className="cp-sv" role="slider" tabIndex={0} aria-label="Насыщенность и яркость" aria-valuenow={Math.round(hsv[1] * 100)} aria-valuetext={`насыщенность ${Math.round(hsv[1] * 100)}, яркость ${Math.round(hsv[2] * 100)}`}
        style={{ '--hue': `hsl(${hsv[0]} 100% 50%)` }} onPointerDown={drag((x, y) => put([hsv[0], x, 1 - y]))}
        onKeyDown={(e) => { if (['ArrowUp', 'ArrowDown'].includes(e.key)) step(2, 1, 0.03)(e); else step(1, 1, 0.03)(e); }}><i style={{ left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%`, background: hsvToHex(...hsv) }} /></div>
      <div className="cp-hue" role="slider" tabIndex={0} aria-label="Оттенок" aria-valuemin={0} aria-valuemax={359} aria-valuenow={Math.round(hsv[0])} onPointerDown={drag((x) => put([Math.min(359.9, x * 360), hsv[1], hsv[2]]))} onKeyDown={step(0, 359.9, 4)}><i style={{ left: `${hsv[0] / 3.6}%`, background: `hsl(${hsv[0]} 100% 50%)` }} /></div>
      {field && <input className="input" aria-label="Код цвета" placeholder="#b8213f" value={text} maxLength={7} onChange={(e) => { setText(e.target.value); const h = hex(e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`); if (h) onChange(h); }} />}
    </div>
  );
}
