import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Cross-origin isolation lets DuckDB-Wasm use its multi-threaded build.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

/** Serves the MCP server as one file to download, with the catalog written into it. */
const mcpServer = (): Plugin => {
  const name = 'datapier-mcp.mjs';
  const file = () => readFileSync('mcp/datapier-mcp.mjs', 'utf8').replace('const BUILT_IN = null;', () => `const BUILT_IN = ${JSON.stringify(JSON.parse(readFileSync('src/docs/tools.json', 'utf8')))};`);
  return {
    name: 'datapier-mcp',
    configureServer(server) {
      server.middlewares.use(`/${name}`, (_req, res) => { res.setHeader('Content-Type', 'text/javascript'); res.end(file()); });
    },
    generateBundle() { this.emitFile({ type: 'asset', fileName: name, source: file() }); },
  };
};

export default defineConfig({
  // Set BASE_PATH when serving from a subpath, e.g. "/datapier/" on GitHub Pages.
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), tailwindcss(), mcpServer()],
  build: { rollupOptions: { input: ['index.html', 'docs/index.html'] } },
  server: { port: 5178, headers: isolation },
  preview: { port: 5178, headers: isolation },
  optimizeDeps: { exclude: ['@duckdb/duckdb-wasm'] },
  worker: { format: 'es' },
});
