import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin, type ViteDevServer } from 'vite';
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

/** Serves the docs site at /docs/ while developing. The build makes it with `vitepress build`; to write pages with live reload, use `pnpm docs:dev`. */
const docsSite = (): Plugin => ({
  name: 'datapier-docs',
  configureServer(server) {
    let docs: Promise<ViteDevServer> | undefined;
    server.middlewares.use('/docs', async (req, res, next) => {
      try {
        docs ??= import('vitepress').then((v) => v.createServer('docs/site', { middlewareMode: true, hmr: false, ws: false })) as unknown as Promise<ViteDevServer>;
        req.url = req.originalUrl;
        (await docs).middlewares(req, res, next);
      } catch (e) { next(e); }
    });
    server.httpServer?.on('close', () => void docs?.then((d) => d.close()));
  },
});

export default defineConfig(({ command }) => ({
  // On your own computer, the menu can show a command that works from any folder. Never in a published build.
  define: { __PROJECT_FOLDER__: JSON.stringify(command === 'serve' ? import.meta.dirname : '') },
  // Set BASE_PATH when serving from a subpath, e.g. "/datapier/" on GitHub Pages.
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), tailwindcss(), mcpServer(), docsSite()],
  server: { port: 5178, headers: isolation },
  preview: { port: 5178, headers: isolation },
  optimizeDeps: { exclude: ['@duckdb/duckdb-wasm'] },
  worker: { format: 'es' },
}));
