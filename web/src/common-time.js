/* «Общее окно»: two calendars find a time without showing each other a single event.
   Only merged busy stretches travel (no titles, no places), rounded outwards to 15 minutes. */
const Q = 9e5;
export function merge(list) {
  const out = [];
  for (const [a, b] of list.filter(([x, y]) => y > x).sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}
export const busyFrom = (events, from, to) => merge(events.map(([a, b]) => [Math.max(from, Math.floor(a / Q) * Q), Math.min(to, Math.ceil(b / Q) * Q)]));
const intersect = (x, y) => { const out = []; for (const [a, b] of x) for (const [c, d] of y) { const s = Math.max(a, c), e = Math.min(b, d); if (e > s) out.push([s, e]); } return out; };
const subtract = (free, busy) => { let out = free; for (const [c, d] of busy) out = out.flatMap(([a, b]) => (d <= a || c >= b ? [[a, b]] : [[a, c], [d, b]].filter(([s, e]) => e > s))); return out; };
/** a, b = { awake: [[from, to]], busy: [[from, to]] } in ms → starts of slots that suit both, at most two a day */
export function commonSlots(a, b, minutes, { from = 0, max = 6 } = {}) {
  const len = minutes * 6e4, out = [];
  for (const [awakeFrom, awakeTo] of intersect(a.awake, b.awake).sort((x, y) => x[0] - y[0])) {
    let today = 0;
    for (const [s, e] of subtract([[Math.max(awakeFrom, from), awakeTo]], merge([...a.busy, ...b.busy]))) {
      const start = Math.ceil(s / 18e5) * 18e5;
      if (start + len <= e && today < 2 && out.length < max) { out.push(start); today++; }
    }
  }
  return out;
}
