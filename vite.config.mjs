import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import i18n from './vite.i18n.mjs';

export default defineConfig({
  root: 'web',
  plugins: [react(), i18n({ strict: !process.env.I18N_DRAFT })],
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 4000 },
  server: { port: 5178, proxy: { '/api': 'http://127.0.0.1:4745', '/media': 'http://127.0.0.1:4745' } },
});
