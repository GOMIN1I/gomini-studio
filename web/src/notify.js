/* Reminders for calendar events.
   Inside the iPhone / Mac app the plan is handed to the native shell, which turns it into real system notifications
   (they fire even when the app is closed). In a plain browser the same plan runs on timers while the tab is open. */
import { plural } from './i18n.js';
import { useSyncExternalStore } from 'react';
import { api, onEvent, toast } from './api.js';
import { instant, toWall, wallT12 } from './tz.js';

const PREFS_KEY = 'gomini.notify.prefs';
const DEFAULTS = { on: true, lead: 15, tasks: true, tasksAt: 600, people: true }; // lead = minutes before the start, tasksAt = minutes from midnight
const ALLDAY_AT = 9 * 60;                       // all-day events remind at 9:00 on the day
const HORIZON_DAYS = 14;
export const LEADS = [0, 5, 10, 15, 30, 60, 120, 1440];

// ---------- prefs + status (tiny external store) ----------
const subs = new Set();
let prefs = (() => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return { ...DEFAULTS }; } })();
let status = native() ? 'unknown' : ('Notification' in window ? Notification.permission : 'unsupported'); // unknown | granted | denied | default | unsupported
let snap = { prefs, status };
const emit = () => { snap = { prefs, status }; subs.forEach((f) => f()); };

export function setPrefs(patch) {
  prefs = { ...prefs, ...patch };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage unavailable */ }
  emit();
  schedule(true);
}
export function useNotify() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => snap);
}

function native() { return window.webkit?.messageHandlers?.gominiNative; }
const send = (msg) => { try { native()?.postMessage(msg); } catch { /* ignore */ } };

window.addEventListener('gomini-notify', (e) => { status = e.detail?.status || status; emit(); });

export async function requestPermission() {
  if (native()) { send({ type: 'request' }); return; }
  if (!('Notification' in window)) return;
  try { status = await Notification.requestPermission(); } catch { /* ignore */ }
  emit(); schedule(true);
}

export function sendTest() {
  if (native()) { send({ type: 'test' }); return; }
  if (status === 'granted') setTimeout(() => new Notification('GOMINI STUDIO', { body: 'Уведомления работают' }), 4000);
  toast('Тестовое уведомление придёт через 5 секунд');
}

// ---------- the plan ----------
export { plural };
export function leadText(min) {
  if (min <= 0) return 'в момент начала';
  if (min % 1440 === 0) { const d = min / 1440; return `за ${d} ${plural(d, 'день', 'дня', 'дней')}`; }
  if (min % 60 === 0) { const h = min / 60; return `за ${h} ${plural(h, 'час', 'часа', 'часов')}`; }
  return `за ${min} ${plural(min, 'минуту', 'минуты', 'минут')}`;
}
const t12 = (d) => wallT12(toWall(d)); // always the studio clock, see tz.js
function inText(min) {
  if (min <= 0) return 'Начинается сейчас';
  if (min % 1440 === 0) { const d = min / 1440; return d === 1 ? 'Завтра' : `Через ${d} ${plural(d, 'день', 'дня', 'дней')}`; }
  if (min % 60 === 0) { const h = min / 60; return `Через ${h} ${plural(h, 'час', 'часа', 'часов')}`; }
  return `Через ${min} ${plural(min, 'минуту', 'минуты', 'минут')}`;
}

/** One line a day about the tasks due then, so ten tasks never mean ten banners. */
export function taskPlan(rows, p = prefs, nowMs = Date.now()) {
  if (!p.on || !p.tasks) return [];
  const days = new Map();
  for (const r of rows || []) { const d = String(r.props?.date || '').slice(0, 10); if (!r.props?.done && /^\d{4}-\d{2}-\d{2}$/.test(d)) days.set(d, [...(days.get(d) || []), r.title || 'Без названия']); }
  const out = [];
  for (const [d, names] of days) {
    const at = instant(`${d}T00:00:00`).getTime() + p.tasksAt * 60000;
    if (at <= nowMs + 1000 || at > nowMs + HORIZON_DAYS * 86400000) continue;
    out.push({ id: `tasks-${d}`, title: names.length === 1 ? names[0] : `На сегодня: ${names.length} ${plural(names.length, 'задача', 'задачи', 'задач')}`, body: names.length === 1 ? 'Задача на сегодня' : names.slice(0, 3).join(', ') + (names.length > 3 ? ' и другие' : ''), at: Math.round(at / 1000), route: '#/p/tasks' });
  }
  return out;
}
/** A message, a friend request: shown right away, unless the person is already looking at it. */
export function notifyNow({ title, body = '', route = '#/people', id = '' }) {
  if (!prefs.on || !prefs.people) return;
  const t = String(title).slice(0, 120), b = String(body).slice(0, 240);
  if (native()) { send({ type: 'notify', title: t, body: b, route, id }); return; }
  if (status !== 'granted') return;
  const n = new Notification(t, { body: b, tag: id || undefined }); n.onclick = () => { window.focus(); location.hash = route; n.close(); };
}
export const badge = (count) => { if (native()) send({ type: 'badge', count }); };

export function buildPlan(rows, p = prefs, nowMs = Date.now()) {
  const out = [];
  if (!p.on) return out;
  const horizon = nowMs + HORIZON_DAYS * 86400000;
  for (const r of rows || []) {
    const props = r.props || {};
    if (props.done || !props.start) continue;
    const lead = props.remind === undefined || props.remind === null || props.remind === '' ? p.lead : Number(props.remind);
    if (!(lead >= 0)) continue; // -1 = no reminder
    const allDay = !!props.allday || String(props.start).length <= 10;
    let startMs; let at; let body;
    if (allDay) {
      const day = instant(`${String(props.start).slice(0, 10)}T00:00:00`); // midnight on the studio clock
      startMs = day.getTime();
      at = startMs + ALLDAY_AT * 60000 - (lead >= 1440 ? lead * 60000 : 0);
      body = lead >= 1440 ? `${inText(lead)} · весь день` : 'Сегодня · весь день';
    } else {
      const s = instant(props.start);
      if (Number.isNaN(s.getTime())) continue;
      startMs = s.getTime();
      at = startMs - lead * 60000;
      body = `${inText(lead)} · ${t12(s)}`;
    }
    if (at <= nowMs + 1000 || at > horizon) continue;
    out.push({ id: r.id, title: r.title || 'Событие', body, at: Math.round(at / 1000) });
  }
  return out.sort((a, b) => a.at - b.at);
}

// ---------- delivery ----------
let lastHash = '';
let timers = [];
function deliver(plan, force) {
  const hash = JSON.stringify(plan);
  if (!force && hash === lastHash) return;
  lastHash = hash;
  if (native()) { send({ type: 'schedule', items: plan }); return; }
  // browser fallback: timers while the page is open
  timers.forEach(clearTimeout); timers = [];
  const now = Date.now();
  for (const it of plan) {
    const wait = it.at * 1000 - now;
    if (wait > 2147483000) continue;
    timers.push(setTimeout(() => {
      if (status === 'granted') { const n = new Notification(it.title, { body: it.body }); n.onclick = () => { window.focus(); location.hash = it.route || '#/p/calendar'; }; }
      else toast(`${it.title} · ${it.body}`);
    }, wait));
  }
}

let running = false;
let debounce;
async function load() {
  const [ev, td] = await Promise.all(['events', 'tasks'].map((id) => api.db(id).catch(() => null))); // either may not exist yet
  if (ev || td) deliver([...buildPlan(ev?.rows), ...taskPlan(td?.rows)].sort((a, b) => a.at - b.at));
}
export function schedule(force = false) {
  clearTimeout(debounce);
  debounce = setTimeout(() => { if (force) lastHash = ''; load(); }, force ? 50 : 1500);
}

/** Called once from App: keeps the schedule in step with the events database. */
export function startReminders() {
  if (running) return;
  running = true;
  if (native()) send({ type: 'status' });
  schedule(true);
  onEvent((ev) => {
    // settings count too: a new time zone moves every reminder (an unchanged plan is not sent again)
    const ids = (ev.ids || []).filter((i) => i !== 'device');
    if (ids.length) schedule();
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') schedule(true); });
  setInterval(() => schedule(true), 15 * 60000); // the "next 14 days" window slides forward
}
