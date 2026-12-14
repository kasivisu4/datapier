// Puts DuckDB's engine files and extensions in public/, served exactly as shipped.
// - Workers and .wasm are copied from node_modules, so the dev server never rewrites them.
// - Extensions are fetched once from DuckDB's official repository, so the app never
//   downloads code while it runs and works offline.
// Runs after `pnpm install`.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = 'node_modules/@duckdb/duckdb-wasm/dist';
const ENGINE_FILES = [
  'duckdb-base.wasm',
  'duckdb-browser-base.worker.js',
  'duckdb-threads.wasm',
  'duckdb-browser-threads.worker.js',
  'duckdb-browser-threads.pthread.worker.js',
];
mkdirSync('public/duckdb', { recursive: true });
for (const f of ENGINE_FILES) {
  // Drop source-map pointers: the maps aren't shipped with every file.
  if (f.endsWith('.js')) writeFileSync(`public/duckdb/${f}`, readFileSync(join(dist, f), 'utf8').replace(/\/\/# sourceMappingURL=\S+/g, ''));
  else copyFileSync(join(dist, f), `public/duckdb/${f}`);
}
console.log(`Copied DuckDB engine files to public/duckdb`);

// json parses SQL before it runs and reads JSON files; parquet reads Parquet files. Only the single-threaded
// engine (wasm_eh) can load them: see startHelper in src/engine/duckdb.ts.
const EXTENSIONS = ['json', 'parquet'];
const PLATFORMS = ['wasm_eh'];
// DuckDB-Wasm reports its engine version as e.g. "v2.0.0"; keep in step with the package.
const version = process.env.DUCKDB_VERSION ?? 'v2.0.0';

for (const platform of PLATFORMS) {
  for (const ext of EXTENSIONS) {
    const dir = `public/duckdb-extensions/${version}/${platform}`;
    const file = `${dir}/${ext}.duckdb_extension.wasm`;
    if (existsSync(file) && readFileSync(file).length > 0) continue;
    const url = `https://extensions.duckdb.org/${version}/${platform}/${ext}.duckdb_extension.wasm`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    console.log(`Saved ${file}`);
  }
}
