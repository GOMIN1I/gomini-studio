// Packs the MCP server into one file that ships inside the app, so people need Node but not this repository.
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false,
  ssr: { noExternal: true, target: 'node' },
  build: { ssr: 'mcp/server.mjs', outDir: 'web/dist/mcp', emptyOutDir: true, target: 'node20', rollupOptions: { output: { entryFileNames: 'gomini-mcp.mjs' } } },
});
