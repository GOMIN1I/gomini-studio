import { tr } from './i18n.js';
import { useEffect, useRef, useState, useCallback, useSyncExternalStore } from 'react';
import { setZone } from './tz.js';

export const CLIENT = Math.random().toString(36).slice(2);

async function req(method, path, body) {
  const r = await fetch(path, {
    method,
    headers: { 'content-type': 'application/json', 'x-client': CLIENT },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(tr(j.error) || r.statusText);
  return j;
}

export const api = {
  tree: () => req('GET', '/api/tree'),
  page: (id) => req('GET', `/api/pages/${id}`),
  create: (body) => req('POST', '/api/pages', body),
  update: (id, patch) => req('PATCH', `/api/pages/${id}`, patch),
  trash: (id) => req('DELETE', `/api/pages/${id}`),
  destroy: (id) => req('DELETE', `/api/pages/${id}?hard=1`),
  restore: (id) => req('POST', `/api/pages/${id}/restore`),
  duplicate: (id) => req('POST', `/api/pages/${id}/duplicate`),
  trashList: () => req('GET', '/api/trash'),
  search: (q) => req('GET', `/api/search?q=${encodeURIComponent(q)}`),
  db: (id) => req('GET', `/api/db/${id}`),
  setDb: (id, patch) => req('PATCH', `/api/db/${id}`, patch),
  settings: () => req('GET', '/api/settings'),
  setSettings: (patch) => req('PATCH', '/api/settings', patch),
  studio: () => req('GET', '/api/dashboard/studio'),
  money: (month) => req('GET', `/api/dashboard/money${month ? `?month=${month}` : ''}`),
  sync: () => req('POST', '/api/sync'),
  device: () => req('GET', '/api/device'),
  deviceSync: () => req('POST', '/api/device/sync'),
  discover: () => req('POST', '/api/device/discover'),
  pair: (name, code) => req('POST', '/api/device/pair', { name, code }),
  unpair: () => req('POST', '/api/device/unpair'),
  newCode: () => req('POST', '/api/device/code'),
  async upload(file) {
    const r = await fetch('/api/upload', { method: 'POST', headers: { 'x-filename': encodeURIComponent(file.name), 'x-client': CLIENT }, body: file });
    if (!r.ok) throw new Error('upload failed');
    return r.json();
  },
};

// ---------- live events ----------
const listeners = new Set();
let es;
export function connectEvents() {
  if (es) return;
  es = new EventSource('/api/events');
  es.onmessage = (e) => {
    try { const ev = JSON.parse(e.data); listeners.forEach((fn) => fn(ev)); } catch {}
  };
}
export function onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// ---------- tiny global store ----------
export const isMobile = () => window.matchMedia('(max-width: 760px)').matches;
const state = { tree: [], hubs: [], settings: {}, route: parseRoute(), peek: null, palette: false, modal: null, sidebar: !isMobile(), toast: null, device: null, treeLoaded: false, capture: false, wallpaper: null, look: { theme: 'dark', motion: 'live', light: false } };
const subs = new Set();
export const store = {
  get: () => state,
  set(patch) { Object.assign(state, patch); subs.forEach((f) => f()); },
  subscribe(f) { subs.add(f); return () => subs.delete(f); },
};
let snapshotVersion = 0;
let snap = { ...state };
store.subscribe(() => { snapshotVersion++; snap = { ...state }; });
export function useStore(sel = (s) => s) {
  const s = useSyncExternalStore(store.subscribe, () => snap);
  return sel(s);
}

export async function refreshTree() {
  const t = await api.tree();
  store.set({ tree: t.pages, hubs: t.hubs, treeLoaded: true });
}
export async function refreshSettings() {
  const settings = await api.settings();
  setZone(settings.timezone);
  store.set({ settings });
}

export function toast(text) {
  store.set({ toast: { text, at: Date.now() } });
  setTimeout(() => { if (Date.now() - store.get().toast?.at >= 2400) store.set({ toast: null }); }, 2500);
}

// ---------- routing ----------
function parseRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  const [kind, id] = h.split('/');
  if (kind === 'p' && id) return { page: id };
  if (kind === 'people') return { page: 'people', thread: id || null };
  return { page: 'home' };
}
window.addEventListener('hashchange', () => store.set({ route: parseRoute(), peek: null }));
export const go = (id) => {
  if (store.get().route.page === id) store.set({ peek: null });
  if (isMobile()) store.set({ sidebar: false });
  location.hash = `#/p/${id}`;
};
export async function refreshDevice() {
  try { store.set({ device: await api.device() }); } catch { store.set({ device: { platform: 'web' } }); }
}
export const openPeek = (id) => store.set({ peek: id });

// ---------- hooks ----------
export function usePage(id) {
  const [page, setPage] = useState(null);
  const [error, setError] = useState(null);
  const [extVersion, setExtVersion] = useState(0);
  const extOrigin = useRef(null);
  const load = useCallback(async (external = false) => {
    try {
      const p = await api.page(id);
      setPage(p); setError(null);
      if (external) setExtVersion((v) => v + 1);
    } catch (e) { setError(e.message); }
  }, [id]);
  useEffect(() => { setPage(null); load(); }, [load]);
  useEffect(() => onEvent((ev) => {
    if (!ev.ids?.includes(id)) return;
    if (ev.origin !== CLIENT) extOrigin.current = ev.origin;
    load(ev.origin !== CLIENT);
  }), [id, load]);
  return { page, setPage, error, reload: load, extVersion, extOrigin };
}

export function useDb(id) {
  const [db, setDbState] = useState(null);
  const timer = useRef();
  const load = useCallback(async () => {
    if (!id) return;
    try { setDbState(await api.db(id)); } catch { setDbState(false); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => onEvent(() => { clearTimeout(timer.current); timer.current = setTimeout(load, 120); }), [load]);
  return { db, setDb: setDbState, reload: load };
}

export function useLive(fetcher, deps = []) {
  const [data, setData] = useState(null);
  const timer = useRef();
  const load = useCallback(async () => { try { setData(await fetcher()); } catch (e) { console.error(e); } }, deps);
  useEffect(() => { load(); }, [load]);
  useEffect(() => onEvent(() => { clearTimeout(timer.current); timer.current = setTimeout(load, 200); }), [load]);
  return { data, reload: load };
}

export function debounce(fn, ms) {
  let t, last = null;
  const d = (...a) => { last = a; clearTimeout(t); t = setTimeout(() => { last = null; fn(...a); }, ms); };
  d.flush = () => { clearTimeout(t); if (last) { const a = last; last = null; fn(...a); } };
  return d;
}
