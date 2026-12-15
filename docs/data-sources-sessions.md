# Build sessions: Hugging Face datasets, ClickHouse and Enrichment

How to build the [plan](./data-sources-plan.md), one session at a time. Each session ends in one commit that passes `npx tsc --noEmit`, `npx vitest run` and the journeys it names in `.claude/skills/verify-datapier`, and changes nothing the next session needs to undo.

## What the code does today

These facts decide the shape of every session below.

- **One dataset at a time, in one table.** Every file becomes the DuckDB table `raw` (`RAW_TABLE` in `src/core/pack.ts`), "never changed after loading". The Domain pack's `compileSelect` turns it into the Brief's view, and `syncViews` in `src/app/store.ts` creates more views by name for each set of Filters. Charts, Checks, Tile facts, answers and the SQL editor all read those names.
- **Loading has two paths, both in `src/engine/duckdb.ts`.** CSV goes straight into the main engine. Parquet and JSON go through a helper engine (the threaded build can't load extensions) and move to the main engine as Arrow in 16 MB pieces (`loadThroughHelper`). A link is only a way to get a `File`: `resolveLink` (`src/core/dataLink.ts`) finds the address, and `download` (`src/app/download.ts`) fetches the whole file, up to 1 GB.
- **SQL is written as text, for DuckDB, all over.** Chart specs carry SQL fragments (`{ sql: '…' }` marks, Measures, `CAST(… AS DOUBLE)`, `date_trunc`, `NULL::DATE`) from `src/spec/compile.ts` and the packs. Mosaic's ClickHouse support only writes the parts of a query that Mosaic itself builds; DataPier's fragments pass through as they are.
- **User SQL is checked with DuckDB's own parser** (`guardedQuery`, `src/core/sqlGuard.ts`), which can't read ClickHouse's dialect.
- **Nothing about a dataset survives a reload.** The Brief and Layout live in memory (`history` in the store) and in share links (`src/core/share.ts`); only settings use `localStorage`. "Saved with the dataset" in CONTEXT.md is a goal, not code yet.
- **A Tool states its effect** (`read`, `view`, `meaning`, `data`) and who may call it (`src/core/tool.ts`); the Catalog is generated from them, and `data.open` is the one way an agent opens data.

## What this changes in the agreed design

1. **Live charts need more than Mosaic.** ADR 0001 assumed charts would work through Mosaic as they are. They won't, for two reasons: the Brief's view and every Filter view are created with `CREATE VIEW`, which a read-only ClickHouse refuses, and chart specs embed DuckDB SQL. Live therefore needs (a) the views written into each query instead of created, and (b) DataPier's SQL fragments checked against ClickHouse. Session C1 measures how much breaks before anything is built.
2. **An Enrichment can't add a column to `raw`.** `raw` never changes after loading. The new columns go into a table of their own, joined to the file by row.
3. **"Saved with the dataset" means saved with the dashboard.** Like the Brief, an Enrichment lives in the dashboard and in its share links, until DataPier remembers datasets between visits.

## The shapes chosen

For each seam, two shapes were sketched. The one picked gives each piece of state one owner and leaves callers knowing least.

### Loading rows (Hugging Face, and copying from ClickHouse)

- *Rejected:* turn everything into a `File` and keep `loadFile`. A Hugging Face dataset would be downloaded whole (up to 1 GB) to keep its first million rows, and its several Parquet files would need joining first.
- *Chosen:* the engine gets one entry, `loadRows(from, limit)`, where `from` is a `File`, a list of Parquet addresses, or an Arrow stream. The helper reads Parquet addresses with partial downloads, so only the rows needed are fetched (Hugging Face allows this from DataPier's site: checked, it answers `206` with `Content-Range`). A ClickHouse copy arrives as an Arrow stream and uses the 16 MB piece path that exists. The engine alone knows how rows reach `raw`.
- Finding the files is pure and separate: `src/core/hfDataset.ts` reads Hugging Face's dataset API (`/splits`, `/parquet`, `/size` on `datasets-server.huggingface.co`, all open to DataPier's site) with `fetch` passed in, so tests need no network.

### Where queries run (Live datasets)

- *Rejected:* give every caller a "which database" argument. Thirty-odd call sites would each learn about ClickHouse.
- *Chosen:* the engine owns a **Database** with two adapters, DuckDB and ClickHouse. `applyView` and `addFilteredView` record a view's SQL instead of creating it when the dataset is Live; the ClickHouse adapter writes recorded views into each query as subqueries before sending it, with `readonly=1`. Charts keep naming views and never learn the difference.
- Each Tool gets `works: ('loaded' | 'live')[]`, defaulting to loaded only. The Catalog, the docs and the greyed-out buttons read it; there is no second list.

### Enrichment

- *Rejected:* `ALTER TABLE raw ADD COLUMN`. It breaks "raw never changes", and Undo would have to drop columns.
- *Chosen:* the file loads into `raw_file`, and `raw` becomes a view: the file joined, by row, to one table per Enrichment. Packs, Checks, the SQL editor and share links keep reading `raw` and see the new columns without changing. The Enrichment's record (task, input column, model and version, options, Check labels) lives in the dashboard, so Undo and share links carry it; a share link carries the values too, so whoever opens it doesn't rerun the model.
- A **runner** is `run(task, texts, model, options, onProgress, signal) → { answer, confidence }[]`. The first adapter is Transformers.js in a Web Worker (the library is about 10 MB; each model downloads once, tens to hundreds of MB). The second, Hugging Face's servers, comes later; with two adapters it is a real seam.

## Sessions

Order: Hugging Face, then ClickHouse, then Enrichment. Within each, a session needs only the ones before it.

### H1 · Hugging Face dataset pages (built)

Built as `loadParquetLinks(name, urls, limit)` in the engine, beside `loadFile`; C2 adds an Arrow stream the same way. The picker also shows for a single part with more rows than the cap, so the person can change it. Checked by `drive.mjs datasets`.


- `src/core/hfDataset.ts`: from a dataset page link to its parts (configuration and split), each with Parquet addresses, rows and size. Errors in words: gated, private, not converted to Parquet yet.
- `loadRows` in the engine, with the row cap (1 million by default, a setting).
- On the start screen, a dataset page link shows a small picker of its parts; the biggest training split is chosen first.
- `DatasetProfile` learns `totalRows`, and the dashboard says "First 1,000,000 of 40,213,551 rows".
- `data.open` takes dataset pages too, with optional `part`; without it the default part opens.
- Check: unit tests with recorded API answers; a journey that opens a small public dataset in the real app; one opened by an agent over MCP.

### H2 · Example datasets on the start screen (built)

Census income (one click), California housing (three parts) and bank complaints (16.5 million rows, picker with the cap).


- Three or four ready-made public datasets, one of them bank complaints, each opening in one click through H1's path.
- Docs: the "From a link" guide section gains dataset pages, generated from the code comments as now.

### C1 · Does Live work? (findings only, done)

Done: see the [C1 findings](./c1-clickhouse-findings.md). The chart matrix has 1,764 combinations, not 156. Views written into queries work. What fails is a dozen DuckDB-only fragments: Tile facts, the readable-number label, and a few pack and date helpers. [ADR 0001](./adr/0001-live-datasets-through-mosaic.md) now records the hybrid: Mosaic writes the chart queries, and DataPier keeps a small dialect for its own fragments, which it hands back to Mosaic as Mosaic covers them.

- A local ClickHouse in Docker with the sample loans; Mosaic's main branch built and pinned in a scratch branch.
- Run the chart matrix (`loans.matrix.test.mjs`, 1,764 combinations) against it with views written into the queries.
- Write down what fails and why: DuckDB-only SQL in `compile.ts` and packs, ClickHouse features Mosaic hasn't done. Correct ADR 0001 with the result. This decides how big C3 is.

### C2 · Connection, and copying a query into the browser (built)

Built as `src/core/clickhouse.ts` (requests, errors, the copy query, cutting the Arrow stream), `src/app/connection.ts` (the only holder of the password) and `loadArrowStream` in the engine, beside `loadParquetLinks`. The rows arrive as ClickHouse's Arrow stream, uncompressed, since DuckDB-Wasm can't read its default LZ4. Types DuckDB would get wrong (`DateTime` as seconds, `Enum`, `Int128`, `IPv4`) are converted in the copy query. Checked against ClickHouse 26.11 in Docker, from the real app; `clickhouse.data.test.mjs` runs against a server when `CLICKHOUSE_URL` is set. Agents can't copy yet: that is C4.

- A Connection: address, user, password (kept until the tab closes; remembered only if asked), always `readonly=1`. Settings shows it; the password never reaches logs, share links or agents.
- "Copy into the browser": a query's result arrives as Arrow through `loadRows` and becomes a Loaded dataset. Useful on its own, before Live.
- The docs say what a ClickHouse admin must allow (requests from DataPier's site).

### C3 · Live datasets (built)

Built as `useLive`/`useLoaded` in `engine/duckdb.ts` (the Database seam), `engine/live.ts` (rows, profile and Mosaic connector on ClickHouse), `core/live.ts` (views written into queries, types, the profile query) and `core/dialect.ts` (the SQL that differs). Mosaic is the pinned `d8dc2ab`, packed in `vendor/`. The chart matrix passes 1,766 of 1,766 on each database. Checked in the real app against ClickHouse 26.11: the same KPIs, Checks and cross-filters as the Loaded dataset, the SQL panel, and copying a Live dataset in. Every Tool works Live, so no Tool needed a `works` field yet; sharing waits for C4.


- First, move from Mosaic 0.35.1 to the pinned `main` commit (a breaking change, untested), with `preagg: { enabled: false }`.
- The Database seam and its ClickHouse adapter, with views written into queries.
- The dialect from [ADR 0001](./adr/0001-live-datasets-through-mosaic.md#the-dialect-today): one function per fragment in its table, each with a DuckDB and a ClickHouse form; the readable-number label moves to JavaScript if it can.
- The chart matrix runs on both databases, ClickHouse in Docker: 1,764 of 1,764 on each.
- Tools state `works`; what doesn't work live is greyed out with the reason and offers "Copy these rows into the browser", which copies the current filtered rows, up to the row cap.
- The dashboard shows **Live** or **Loaded** and the row count. Without profiling, the model gets column names and types only.
- The SQL editor sends SQL to ClickHouse as written; the Connection's grants, not DuckDB's parser, stop changes (`readonly=1` per request; a user locked to `readonly=1` needs `readonly=2`, see the ADR).

### C4 · Sharing and agents on Live datasets

- A share link of a Live dashboard either copies the data (with the upload warning) or opens live, and whoever opens it signs in to ClickHouse.
- `data.open` can open a Live dataset only on a Connection the person signed in to in this tab.

### E1 · Room for new columns

- `raw_file` plus `raw` as a view; Enrichment records in the dashboard, Undo and share links. A fake runner in tests, no model yet.
- Nothing visible changes: every existing journey passes unchanged.

### E2 · The first runner and two tasks

- Transformers.js in a Web Worker: "sort into categories" (zero-shot) and "find personal data".
- A tested model list with each model's licence and download size; the person starts a run after seeing model, size, licence and row count; progress and Cancel.
- The model may propose an Enrichment as a Proposal; only a person starts it.
- Live datasets: it runs on a copied sample, and says so.

### E3 · The Check, and notes on charts

- Label about 20 rows; agreement is saved with the Enrichment, and the column turns from assumed to checked.
- Every chart that uses the column carries the note ("Categories from a model, 18 of 20 agreed with a person", or "not checked yet"), in share links and exports too.

### E4 · Bank presets in the lending pack

- `DomainPack` gains `enrichments`: settings only, such as complaint and ticket categories.
- A journey on public complaint data, end to end: open, enrich, check, chart.

## Before starting

- Mosaic's ClickHouse support is not in a release (newest is 0.35.1). C1 builds it from the main branch; C3 should wait for the release if it is out by then.
- Transformers.js is at 4.3.2; check model choices and sizes in E2, not before.
