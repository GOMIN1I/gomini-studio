import { defineConfig } from 'vite';
import i18n from './vite.i18n.mjs';

// The website. It runs the app's own modules, so it needs the same dictionaries; it is always in English.
export default defineConfig({
  root: 'site', base: './', plugins: [i18n()],
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  server: { port: 5190, fs: { allow: ['..'] } },
});
