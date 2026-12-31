/* Motion kit: small celebratory effects that live outside React (DOM particles + Web Animations API).
   Everything here is fire-and-forget, removes its own nodes and is silent for people who asked for reduced motion. */

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const PALETTE = ['#ff5a4d', '#ffc83d', '#4ade80', '#5ab0ff', '#c084fc', '#ff8fc7', '#f5efe6'];
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

let layer;
function getLayer() {
  if (layer && layer.isConnected) return layer;
  layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = 'position:fixed;inset:0;z-index:9999;pointer-events:none;overflow:hidden;contain:strict';
  document.body.appendChild(layer);
  return layer;
}

// native haptics (iOS / macOS shell); silently ignored in a plain browser
export function haptic(kind = 'success') {
  try { window.webkit?.messageHandlers?.gominiNative?.postMessage({ type: 'haptic', kind }); } catch { /* not in the app */ }
}

function piece(color) {
  const el = document.createElement('i');
  const s = rand(6, 11);
  const shape = Math.random();
  el.style.cssText = `position:absolute;left:0;top:0;width:${s}px;height:${shape > 0.6 ? s * 0.45 : s}px;background:${color};will-change:transform,opacity;`
    + (shape < 0.35 ? 'border-radius:50%;' : shape < 0.5 ? 'clip-path:polygon(50% 0,62% 38%,100% 38%,69% 60%,80% 100%,50% 76%,20% 100%,31% 60%,0 38%,38% 38%);width:' + s * 1.5 + 'px;height:' + s * 1.5 + 'px;' : 'border-radius:2px;');
  return el;
}

/** Burst of confetti + soft ring from a point. `color` is the accent of the thing that was completed. */
export function burst(x, y, { color, count = 22, power = 1 } = {}) {
  if (reduced()) return;
  const root = getLayer();
  const colors = color ? [color, color, ...PALETTE] : PALETTE;

  const ring = document.createElement('div');
  ring.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:50%;border:2px solid ${color || '#4ade80'};`;
  root.appendChild(ring);
  ring.animate([{ transform: 'scale(.4)', opacity: 0.9 }, { transform: `scale(${3.2 * power})`, opacity: 0 }], { duration: 620, easing: 'cubic-bezier(.16,1,.3,1)' }).onfinish = () => ring.remove();

  for (let i = 0; i < count; i++) {
    const el = piece(pick(colors));
    root.appendChild(el);
    const ang = rand(-Math.PI, 0) + rand(-0.5, 0.5); // fountain upwards
    const dist = rand(36, 96) * power;
    const dx = Math.cos(ang) * dist, dy = Math.sin(ang) * dist;
    const rot = rand(-300, 300);
    const fall = rand(40, 90);
    const dur = rand(700, 1150);
    el.animate([
      { transform: `translate(${x}px,${y}px) rotate(0deg) scale(.4)`, opacity: 1 },
      { transform: `translate(${x + dx}px,${y + dy}px) rotate(${rot * 0.5}deg) scale(1)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${x + dx * 1.15}px,${y + dy + fall}px) rotate(${rot}deg) scale(.7)`, opacity: 0 },
    ], { duration: dur, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' }).onfinish = () => el.remove();
  }
}

/** Full-width confetti rain for a really good moment (a whole day done). */
export function shower({ count = 70 } = {}) {
  if (reduced()) return;
  const root = getLayer();
  const w = window.innerWidth, h = window.innerHeight;
  for (let i = 0; i < count; i++) {
    const el = piece(pick(PALETTE));
    root.appendChild(el);
    const x0 = rand(0, w), drift = rand(-80, 80), rot = rand(-720, 720);
    el.animate([
      { transform: `translate(${x0}px,${-20}px) rotate(0deg)`, opacity: 1 },
      { transform: `translate(${x0 + drift}px,${h + 30}px) rotate(${rot}deg)`, opacity: 1 },
    ], { duration: rand(1400, 2600), delay: rand(0, 650), easing: 'cubic-bezier(.3,.1,.5,1)', fill: 'both' }).onfinish = () => el.remove();
  }
}

/** Everything at once for a completed thing at a client rect. */
export function celebrate(rect, { color, big = false, small = false } = {}) {
  const x = rect ? (rect.left + rect.right) / 2 : window.innerWidth / 2;
  const y = rect ? (rect.top + rect.bottom) / 2 : window.innerHeight / 2;
  burst(x, y, { color, count: big ? 34 : small ? 12 : 22, power: big ? 1.35 : small ? 0.65 : 1 });
  haptic('success');
}

/** The CSS variable --a of a hue-* element, so confetti matches the calendar colour. */
export function accentOf(el) {
  try { return getComputedStyle(el).getPropertyValue('--a').trim() || undefined; } catch { return undefined; }
}
