/* Side panels: every one can be dragged wider or narrower and hidden. Widths live on this device only,
   because a laptop and a big screen want different ones. The main area always keeps room for itself. */
import { useSyncExternalStore } from 'react';

export const PANELS = {
  rail: { name: 'Разделы', def: 76, min: 56, max: 220 },
  deck: { name: 'Навигация', def: 268, min: 200, max: 560 },
  cal: { name: 'Панель календаря', def: 252, min: 208, max: 600 },
};
const KEY = 'gomini:panels', ROOM = 440, TIGHT = 300;
const clamp = (v, a, b) => Math.min(Math.max(v, a), Math.max(a, b));

/** What is really drawn for the saved wishes in a window `win` px wide. */
export function fit(saved, win) {
  const want = (k) => clamp(saved[k]?.w || PANELS[k].def, PANELS[k].min, PANELS[k].max), off = (k) => !!saved[k]?.off;
  const rail = off('rail') ? 0 : want('rail');
  const deck = off('deck') ? 0 : clamp(want('deck'), PANELS.deck.min, win - rail - ROOM);
  const main = win - rail - deck, squeezed = main - PANELS.cal.min < TIGHT;
  const cal = off('cal') || squeezed ? 0 : clamp(want('cal'), PANELS.cal.min, main - ROOM);
  return { rail, deck, cal, squeezed };
}
/** Where a drag to `raw` px ends up: under half of the smallest width the panel hides. */
export const dragTo = (k, raw) => (raw < PANELS[k].min / 2 ? { off: true } : { off: false, w: Math.round(clamp(raw, PANELS[k].min, PANELS[k].max)) });

const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
let saved = typeof localStorage === 'undefined' ? {} : read(), now = null;
const subs = new Set();
function apply() {
  now = fit(saved, window.innerWidth);
  const el = document.documentElement;
  for (const k of ['rail', 'deck', 'cal']) el.style.setProperty(`--${k}`, `${now[k]}px`);
  el.classList.toggle('no-rail', !now.rail); el.classList.toggle('no-deck', !now.deck);
  subs.forEach((f) => f());
}
export function setPanel(k, patch, keep = true) {
  saved = { ...saved, [k]: { ...saved[k], ...patch } }; apply();
  if (keep) try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* storage unavailable */ }
}
export const resetPanels = () => { saved = {}; try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ } apply(); };
export const panels = () => now;
export const usePanels = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, panels);
export function startPanels() { apply(); window.addEventListener('resize', apply); }
