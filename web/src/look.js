// Appearance is a per-device choice, so it lives in localStorage and is applied before the first paint.
// An open page can bring its own paper: then the whole window (panels, menus, the iPhone status bar) follows it.
import { store } from './api.js';

const KEY = 'gomini:look';
const DEFAULTS = { theme: 'dark', motion: 'live' }; // theme: dark | light | auto · motion: live | still | off
const media = window.matchMedia('(prefers-color-scheme: light)');
let tone = null, bar = null; // tone of the open page's paper; what lies under the status bar right now

const read = () => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULTS }; } };
export const isLight = (look) => look.theme === 'light' || (look.theme === 'auto' && media.matches);

function paint(light) {
  const shell = tone ? tone === 'light' : light, root = document.documentElement;
  root.dataset.theme = shell ? 'light' : 'dark';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--ground').trim() || (shell ? '#f7efec' : '#160a0d'));
  window.webkit?.messageHandlers?.gominiNative?.postMessage({ type: 'theme', light: shell, bar: bar ?? shell });
}
function apply(look) {
  const light = isLight(look);
  paint(light);
  store.set({ look: { ...look, light } });
}
export const setShell = (t) => { if (t !== tone) { tone = t; paint(isLight(read())); } };
/** true: dark clock, false: light clock, null: as the window */
export const setBar = (b) => { if (b !== bar) { bar = b; paint(isLight(read())); } };
export function setLook(patch) {
  const next = { ...read(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  apply(next);
}
export function bootLook() {
  apply(read());
  media.addEventListener('change', () => apply(read()));
}
