/* One clock for the whole studio. By default it is the device's own time zone; a person can pin another one in
   Settings → General (setting "timezone", an IANA name), and then every device shows the same clock.

   Storage format:  timed value = ISO instant ("2026-12-12T11:00:00.000Z"), all-day value = "YYYY-MM-DD".
   A timed value WITHOUT a zone ("2026-12-12T15:00") is read as the studio's wall-clock time.

   "Wall" dates: a Date whose UTC fields (getUTCHours, …) hold the studio's wall clock. Use the getUTC* / setUTC* methods on them. */

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
let zone, format, cache;

/** Pin a zone; an empty or unknown name means "same as this device". */
export function setZone(name) {
  let next = name || deviceZone();
  const make = (timeZone) => new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  if (next === zone) return;
  try { format = make(next); } catch { next = deviceZone(); format = make(next); }
  zone = next; cache = new Map();
}
setZone('');
export const currentZone = () => zone;

/** ms to add to an instant to get the wall clock. Offsets only ever change on a quarter of an hour, so they are cached per quarter. */
function offset(ms) {
  if (Number.isNaN(ms)) return NaN;
  const q = Math.floor(ms / 9e5);
  let o = cache.get(q);
  if (o === undefined) {
    const p = {};
    for (const x of format.formatToParts(new Date(q * 9e5))) p[x.type] = Number(x.value);
    o = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - q * 9e5;
    if (cache.size > 5000) cache.clear();
    cache.set(q, o);
  }
  return o;
}

/** absolute instant -> wall date (UTC fields = studio clock) */
export const toWall = (d) => new Date(d.getTime() + offset(d.getTime()));
/** wall date -> absolute instant. A time skipped by a clock change moves forward by the length of the gap. */
export function fromWall(w) {
  const ms = w.getTime();
  const early = ms - offset(ms - 864e5), late = ms - offset(ms + 864e5); // offsets before and after a possible change
  if (early + offset(early) === ms) return new Date(early);
  if (late + offset(late) === ms) return new Date(late);
  return new Date(early);
}
/** "now" as a wall date */
export const nowWall = () => toWall(new Date());

const ISO = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i;

/** Stored string -> absolute instant (a normal Date). Zone-less strings are studio time. */
export function instant(v) {
  if (v instanceof Date) return new Date(v.getTime());
  const s = String(v ?? '').trim();
  const m = ISO.exec(s);
  if (m && !m[8]) {
    const ms = m[7] ? Number(`0.${m[7]}`) * 1000 : 0;
    return fromWall(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0, Math.round(ms))));
  }
  return new Date(s);
}

const p2 = (n) => String(n).padStart(2, '0');
/** wall date -> "YYYY-MM-DD" */
export const wallYmd = (w) => `${w.getUTCFullYear()}-${p2(w.getUTCMonth() + 1)}-${p2(w.getUTCDate())}`;
/** today on the studio clock, "YYYY-MM-DD" */
export const zoneToday = () => wallYmd(nowWall());
/** "H:MM AM/PM" of a wall date */
export const wallT12 = (w) => `${w.getUTCHours() % 12 || 12}:${p2(w.getUTCMinutes())} ${w.getUTCHours() < 12 ? 'AM' : 'PM'}`;
/** "Lisbon · UTC+1" */
export function zoneLabel(name = zone) {
  const m = name === zone ? Math.round(offset(Date.now()) / 6e4) : null;
  const city = name.split('/').pop().replace(/_/g, ' ');
  if (m === null) return city;
  const a = Math.abs(m);
  return `${city} · UTC${m < 0 ? '−' : '+'}${Math.floor(a / 60)}${a % 60 ? `:${p2(a % 60)}` : ''}`;
}
