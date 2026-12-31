/* The edge of a panel. Drag it, use the arrow keys, double-click for the usual width, drag to the wall to hide. */
import { PANELS, dragTo, setPanel, usePanels } from '../panels.js';

export function Grip({ k, className = '' }) {
  const w = usePanels()[k], p = PANELS[k];
  const down = (e) => {
    if (e.button) return;
    e.preventDefault(); const el = e.currentTarget, from = e.clientX, start = w; let moved = false;
    el.setPointerCapture(e.pointerId); document.documentElement.classList.add('resizing');
    const move = (ev) => { if (!moved && Math.abs(ev.clientX - from) < 3) return; moved = true; setPanel(k, dragTo(k, start + ev.clientX - from), false); };
    const up = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      document.documentElement.classList.remove('resizing');
      if (moved) setPanel(k, {}); else if (!start) setPanel(k, { off: false });
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  const keys = (e) => {
    const go = { ArrowLeft: () => dragTo(k, Math.max(p.min, w - 16)), ArrowRight: () => dragTo(k, Math.max(p.min, w + 16)), Home: () => dragTo(k, p.min), End: () => dragTo(k, p.max), Enter: () => ({ off: !!w }) }[e.key];
    if (go) { e.preventDefault(); e.stopPropagation(); setPanel(k, go()); }
  };
  return <div className={`grip grip-${k} ${w ? '' : 'shut'} ${className}`} role="separator" tabIndex={0} aria-orientation="vertical" aria-label={`Ширина: ${p.name}`} aria-valuemin={0} aria-valuemax={p.max} aria-valuenow={w}
    title={w ? 'Потяни, чтобы изменить ширину. Двойной клик вернёт обычную' : `Показать: ${p.name}`} onPointerDown={down} onKeyDown={keys} onDoubleClick={() => setPanel(k, { off: false, w: p.def })} />;
}
