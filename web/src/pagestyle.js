/* The look of one page: accent, paper, ink, fonts, width. It lives in page.props._look, so it travels with the page.
   Values can come from another person's page: only #rrggbb colours, known font ids and numbers in range ever reach the CSS. */
import '@fontsource-variable/unbounded'; import '@fontsource-variable/playfair-display'; import '@fontsource-variable/caveat'; import '@fontsource-variable/manrope';
import '@fontsource-variable/lora'; import '@fontsource-variable/oswald'; import '@fontsource-variable/jetbrains-mono'; import '@fontsource-variable/comfortaa';
import '@fontsource/pacifico'; import '@fontsource/press-start-2p'; import '@fontsource/rubik-mono-one';

const SYS = '-apple-system, BlinkMacSystemFont, system-ui, sans-serif';
export const FONTS = [ // every one of them has Cyrillic
  ['system', 'Системный', SYS], ['serif', 'New York', `ui-serif, Georgia, serif`], ['rounded', 'Округлый', `ui-rounded, "SF Pro Rounded", ${SYS}`], ['georgia', 'Georgia', 'Georgia, serif'],
  ['manrope', 'Manrope', `"Manrope Variable", ${SYS}`], ['unbounded', 'Unbounded', `"Unbounded Variable", ${SYS}`], ['playfair', 'Playfair', '"Playfair Display Variable", Georgia, serif'], ['lora', 'Lora', '"Lora Variable", Georgia, serif'],
  ['oswald', 'Oswald', `"Oswald Variable", ${SYS}`], ['comfortaa', 'Comfortaa', `"Comfortaa Variable", ${SYS}`], ['caveat', 'Caveat', '"Caveat Variable", cursive'], ['pacifico', 'Pacifico', '"Pacifico", cursive'],
  ['mono', 'JetBrains Mono', '"JetBrains Mono Variable", ui-monospace, monospace'], ['block', 'Rubik Mono', `"Rubik Mono One", ${SYS}`], ['pixel', 'Пиксели', '"Press Start 2P", monospace'],
];
let own = []; // [{id, name, url}] uploaded by the person, kept in the setting "fonts"
export const allFonts = () => [...FONTS, ...own.map((f) => [f.id, f.name, `"${f.id}", ${SYS}`])];
export const fontCss = (id) => (id ? allFonts().find((f) => f[0] === id)?.[2] : undefined);
const loaded = new Set();
export function loadFonts(list) {
  own = (Array.isArray(list) ? list : []).filter((f) => /^own-[a-z0-9]+$/.test(f?.id) && /^\/media\/[^"')\\\s]+$/.test(f?.url)).map((f) => ({ id: f.id, name: String(f.name).slice(0, 40), url: f.url }));
  for (const f of own) if (!loaded.has(f.id)) { loaded.add(f.id); const face = new FontFace(f.id, `url("${f.url}")`); document.fonts.add(face); face.load().catch(() => loaded.delete(f.id)); }
}

export const ACCENTS = ['#b8213f', '#e8503a', '#f08a24', '#e0b400', '#6fae3a', '#0aa17f', '#1f9fd0', '#3563e9', '#7a55e8', '#c14fd6', '#ee6fa0', '#8d7a66'];
export const PAPERS = ['#fbf6ee', '#f4ead9', '#ffe9e2', '#e6f1e6', '#e4eef8', '#efe8f8', '#17171a', '#1a0d14', '#0e1a26', '#10211a', '#241a10', '#000000'];
export const hex = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const luminance = (h) => { const [r, g, b] = rgb(h).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
export const inkOn = (h) => (contrast(h, '#ffffff') >= contrast(h, '#160a0d') ? '#ffffff' : '#160a0d');

export function hsvToHex(h, s, v) { const f = (n) => { const k = (n + h / 60) % 6; return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, '0'); }; return `#${f(5)}${f(3)}${f(1)}`; }
export function hexToHsv(x) { const [r, g, b] = rgb(x).map((v) => v / 255), mx = Math.max(r, g, b), d = mx - Math.min(r, g, b); const h = !d ? 0 : mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx]; }

const accentVars = (a, light) => ({
  '--red': a, '--red-hi': `color-mix(in oklch, ${a} 88%, white)`, '--red-deep': `color-mix(in oklch, ${a} 62%, black)`, '--red-soft': `color-mix(in oklch, ${a} 18%, transparent)`,
  '--red-text': light ? `oklch(from ${a} min(l, .46) c h)` : `oklch(from ${a} max(l, .78) min(c, .15) h)`, '--on-red': inkOn(a),
});
export const readLook = (page) => (page?.kind !== 'row' && page?.props?._look && typeof page.props._look === 'object' ? page.props._look : {});
const mix = (a, b, k) => { const x = rgb(a), y = rgb(b); return `#${x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, '0')).join('')}`; };
/** every surface and text colour that belongs with one paper; quiet text is mixed until it reads (4.6 : 1 on the least favourable surface) */
export function surfaces(paper, ownInk) {
  const light = luminance(paper) > 0.28, ink = ownInk || (light ? '#22141a' : '#f6eeea');
  const raise = light ? mix(paper, '#ffffff', 0.55) : mix(paper, '#ffffff', 0.055), raise2 = light ? mix(paper, ink, 0.07) : mix(paper, '#ffffff', 0.11);
  const quiet = (from) => { for (let k = from; k < 1; k += 0.03) { const c = mix(paper, ink, k); if (contrast(c, raise2) >= 4.6 && contrast(c, paper) >= 4.6) return c; } return ink; };
  const thin = (n) => `color-mix(in srgb, ${ink} ${n}%, transparent)`;
  return {
    '--ground': paper, '--ground-2': mix(paper, ink, 0.03), '--veil': paper, '--raise': raise, '--raise-2': raise2, '--glass': `color-mix(in srgb, ${raise} 80%, transparent)`,
    '--text': ink, '--muted': quiet(0.72), '--faint': quiet(0.56), '--line': thin(13), '--line-2': thin(24), '--hover': thin(7),
  };
}
/** look → { vars, tone, shell } ; tone is set only when the page has its own paper colour, shell is what the rest of the window takes over */
export function lookCss(look, themeLight) {
  const paper = hex(look.paper), accent = hex(look.accent), ink = hex(look.ink), tone = paper ? (luminance(paper) > 0.28 ? 'light' : 'dark') : null, light = tone ? tone === 'light' : themeLight;
  const vars = {};
  if (tone) vars['--scheme'] = tone;
  if (accent) Object.assign(vars, accentVars(accent, light));
  const own = paper ? surfaces(paper, ink) : null;
  if (own) Object.assign(vars, own); else if (ink) Object.assign(vars, { '--text': ink, '--muted': `color-mix(in oklch, ${ink} 76%, transparent)` });
  if (fontCss(look.font)) vars['--font-sans'] = fontCss(look.font);
  if (fontCss(look.head)) vars['--font-display'] = fontCss(look.head);
  return { vars, tone, shell: accent || own ? { ...own, ...(accent ? accentVars(accent, light) : {}) } : null };
}
const SIZES = { s: 0.9, l: 1.15, xl: 1.32 } /* times the usual size, for everything on the page */, WIDTHS = { narrow: 680, wide: 1080, full: 1600 };
export const lookSize = (look) => SIZES[look.size], lookWidth = (look) => WIDTHS[look.width];
export const veilOf = (look) => { const v = Number(look.veil); return Number.isFinite(v) ? Math.min(95, Math.max(0, v)) / 100 : null; };
/** ready-made looks: [name, look, wallpaper] */
export const LOOKS = [
  ['Бордо', { accent: '#b8213f' }, null],
  ['Газета', { accent: '#c0301c', paper: '#f7f1e4', ink: '#1c1712', font: 'lora', head: 'playfair', width: 'narrow' }, null],
  ['Неон', { accent: '#3ddc97', paper: '#0b0e12', ink: '#e8f5ee', font: 'mono', head: 'unbounded' }, null],
  ['Полночь', { accent: '#8b8cf5', font: 'manrope', head: 'unbounded', veil: 45 }, 'grad:night'],
  ['Тетрадь', { accent: '#2f6fdb', paper: '#fdfbf5', ink: '#1d2b46', font: 'caveat', head: 'caveat', size: 'l' }, null],
  ['Афиша', { accent: '#ffb000', paper: '#151210', ink: '#fff4dd', font: 'manrope', head: 'oswald', width: 'wide' }, null],
  ['Мох', { accent: '#7fb069', font: 'rounded', head: 'comfortaa', veil: 55 }, 'grad:moss'],
  ['Пиксели', { accent: '#ff5ca8', paper: '#14101f', ink: '#efe6ff', font: 'mono', head: 'pixel' }, null],
  ['Мел', { accent: '#e8503a', paper: '#ffffff', ink: '#111111', font: 'system', head: 'block' }, null],
];
