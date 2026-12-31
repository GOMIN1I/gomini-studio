import { startLang, systemLang } from './i18n.js';

/* Every module reads its words while it loads, so the language has to be known before the first of them. */
const s = await fetch('/api/settings').then((r) => r.json()).catch(() => ({}));
const lang = s.lang || localStorage.getItem('gomini.lang') || systemLang();
localStorage.setItem('gomini.lang', lang);
await startLang(lang, s.seedLang || 'ru');
window.webkit?.messageHandlers?.gominiNative?.postMessage({ type: 'lang', lang });
await import('./start.jsx');
