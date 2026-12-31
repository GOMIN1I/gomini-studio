import '@fontsource-variable/sofia-sans-extra-condensed';
import '@fontsource-variable/golos-text';
import './style.css';
import { startLang } from '../../web/src/i18n.js';

/* The demos are the app's own modules, and those read their words while they load. */
await startLang('en', 'en');
await import('./demos.js');
