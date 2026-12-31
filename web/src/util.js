import { locale, months, monthYear, dayMonth } from './i18n.js';
import { instant, toWall, nowWall, wallYmd, zoneToday } from './tz.js';

export const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];

export const fmtInt = (n) => (n == null || n === '' || Number.isNaN(Number(n)) ? '—' : Math.round(Number(n)).toLocaleString(locale()));
export const fmtCompact = (n) => {
  if (n == null || n === '') return '—';
  const v = Number(n);
  const a = Math.abs(v);
  if (a >= 1e4) return new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: a >= 1e7 || (a >= 1e5 && a < 1e6) ? 0 : 1 }).format(v).replace(/\.$/, '');
  return Math.round(v).toLocaleString(locale());
};
/** "$1,028" where the sign goes first, "1 028 ₽" everywhere else */
export const withCur = (num, cur) => (/^(en|zh|ja)/.test(locale()) && /^[$£€¥]$/.test(cur) ? String(num).replace(/^([-−+]?)/, `$1${cur}`) : `${num}\u00a0${cur}`);
export const fmtMoney = (n, cur = '₽') => (n == null || n === '' ? '—' : withCur(Math.round(Number(n)).toLocaleString(locale()), cur));
export const fmtSigned = (n) => (n == null ? '' : (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(Math.round(n)).toLocaleString(locale()));

export const monthName = (ym) => { const [y, m] = ym.split('-').map(Number); return monthYear(y, m - 1); };
export const monthShort = (ym) => months('short')[Number(ym.split('-')[1]) - 1];

export const todayStr = zoneToday; // today on the studio clock, see tz.js
export const addDays = (s, n) => { const d = new Date(s.slice(0, 10) + 'T12:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function fmtDate(s, withTime = true) {
  if (!s) return '';
  const timed = s.length > 10 && s[10] === 'T';
  const wall = timed ? toWall(instant(s)) : null; // timed values are instants: read their date and clock on the studio clock
  const date = wall && !Number.isNaN(wall.getTime()) ? wallYmd(wall) : s.slice(0, 10);
  const t = todayStr();
  let label;
  if (date === t) label = 'Сегодня';
  else if (date === addDays(t, 1)) label = 'Завтра';
  else if (date === addDays(t, -1)) label = 'Вчера';
  else {
    const [y, m, d] = date.split('-').map(Number);
    label = `${dayMonth(d, m - 1, 'short')}${y !== nowWall().getUTCFullYear() ? ' ' + y : ''}`;
  }
  if (withTime && wall && !Number.isNaN(wall.getTime())) label += `, ${String(wall.getUTCHours()).padStart(2, '0')}:${String(wall.getUTCMinutes()).padStart(2, '0')}`;
  return label;
}

export const greeting = () => {
  const h = nowWall().getUTCHours();
  return h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
};

export const optColor = (prop, name) => prop?.options?.find((o) => o.name === name)?.color || 'gray';

export const isVideo = (u = '') => /\.(mp4|mov|webm|m4v)(\?|$)/i.test(u);
export const isAudio = (u = '') => /\.(mp3|wav|m4a|ogg|aac|flac)(\?|$)/i.test(u);
export const isImage = (u = '') => /\.(png|jpe?g|gif|webp|avif|svg|heic)(\?|$)/i.test(u);

export const PLATFORM_ICON = { YouTube: 'YT', TikTok: 'TT', Instagram: 'IG', Telegram: 'TG', Website: 'WW', Spotify: 'SP', 'Apple Music': 'AM', SoundCloud: 'SC' };

export function embedUrl(url = '') {
  let m;
  if ((m = url.match(/(?:youtu\.be\/|v=|shorts\/|embed\/|live\/)([\w-]{11})/))) return { src: `https://www.youtube-nocookie.com/embed/${m[1]}`, ratio: /shorts\//.test(url) ? '9/16' : '16/9' };
  if ((m = url.match(/tiktok\.com\/@[\w.-]+\/video\/(\d+)/))) return { src: `https://www.tiktok.com/embed/v2/${m[1]}`, ratio: '9/16', h: 740 };
  if ((m = url.match(/instagram\.com\/(?:p|reel|reels)\/([\w-]+)/))) return { src: `https://www.instagram.com/p/${m[1]}/embed`, ratio: '4/5', h: 720 };
  if ((m = url.match(/t\.me\/([\w]+\/\d+)/))) return { src: `https://t.me/${m[1]}?embed=1&dark=1`, ratio: null, h: 420 };
  if ((m = url.match(/vimeo\.com\/(\d+)/))) return { src: `https://player.vimeo.com/video/${m[1]}`, ratio: '16/9' };
  if ((m = url.match(/open\.spotify\.com\/(track|album|playlist|artist|episode)\/(\w+)/))) return { src: `https://open.spotify.com/embed/${m[1]}/${m[2]}`, ratio: null, h: m[1] === 'track' ? 152 : 380 };
  if ((m = url.match(/figma\.com\/(file|design|proto)\//))) return { src: `https://www.figma.com/embed?embed_host=gomini&url=${encodeURIComponent(url)}`, ratio: '16/10' };
  if (/^https?:\/\//.test(url)) return { src: url, ratio: '16/10', generic: true };
  return null;
}

export const GRADIENTS = ['grad:ink', 'grad:red', 'grad:paper', 'grad:dawn', 'grad:money', 'grad:night', 'grad:graphite', 'grad:moss', 'grad:indigo'];

/** Russian line breaks: a short word never hangs at the end of a line, a number stays with its noun, a dash never starts a line. */
export const tidy = (t) => String(t || '').replace(/(?<=^|[\s(«"])(\p{L}{1,2})[ \t]+(?=\S)/gu, '$1\u00a0').replace(/(\d)[ \t]+(?=\p{L})/gu, '$1\u00a0').replace(/[ \t]+(?=[—–·×])/g, '\u00a0');
