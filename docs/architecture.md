# Architecture

How v1 is built. The scope is in [v1-scope.md](./v1-scope.md) and the terms are in [CONTEXT.md](../CONTEXT.md).

## Shape

DataPier v1 is a web app that runs on your own machine. You start it with `pnpm dev` and open it in a browser. All the data work happens in that browser tab, and the only other connection is to the model you choose.

```
browser tab
├─ UI (React)                 Panels, Layouts, Personas
├─ core/ (pure TypeScript)    Brief, questions, SQL guard, the Domain pack contract: no DOM, no I/O
├─ domain/                    Domain packs: lending, plus a generic pack for any data
├─ engine/ (DuckDB-Wasm)      loads files, profiles, runs SQL in a Web Worker
├─ spec/                      catalog charts → Mosaic spec → linked charts (vgplot)
└─ llm/                       OpenAI-compatible client ──► LM Studio / Ollama / cloud
```

## Choices

| Area | Choice | Why |
| --- | --- | --- |
| Language | TypeScript | One language for the app and for extensions. |
| UI | React 19, Vite, Tailwind CSS 4, Zustand | Common and well supported, with fast reloads. |
| Data | DuckDB-Wasm in a Web Worker | Files never leave the browser. The engine is loaded from the app itself, not a CDN, so it also works offline. |
| Charts | Mosaic vgplot, from a generated Mosaic spec | Cross-filtering runs as SQL in DuckDB, so it stays fast on large data. The spec can be validated before anything is drawn. |
| SQL editor | CodeMirror 6 | Syntax highlighting and table and column suggestions. |
| Models | Any OpenAI-compatible server | LM Studio and Ollama run locally. A cloud endpoint works too, under the privacy rule below. |
| Tests | Vitest | Covers the pure core, the SQL guard, the packs, and that no domain words leak outside `src/domain/`. |

## Domain packs

The core, engine, prompts and UI know no domain. Everything field-specific sits behind one interface, `DomainPack` in `src/core/pack.ts`:

- the column roles to map and the Definitions to ask about
- how the Brief compiles to SQL, and the name of the resulting view
- the number each question is compared on, the Checks, KPIs, catalog charts and summary sentences
- suggested questions, SQL examples, notes for the model, and sample data

After profiling, every installed pack scores how well it fits the data, and the best one is used. A pack must match at least half its roles; otherwise the **generic** pack is used, which only picks a date, a measure and a category. You can switch packs from the top bar. A test fails if a domain word appears anywhere outside `src/domain/`.

To add a pack, write a file in `src/domain/` that exports a `DomainPack` and list it in `src/domain/index.ts`.

## The Brief drives the numbers

The file is loaded as a table that is never changed: `raw`. The pack compiles the Brief into one view, named by the pack (the lending pack calls it `loans`, the generic pack `data`). The view adds the columns the Definitions decide and removes rows the Brief excludes. Every chart, Check and question reads that view. Changing a Brief field rebuilds it and refreshes the dashboard, so a chart can never use a definition the Brief does not show.

SQL tiles are different. They keep the SQL you wrote and are marked as outside the Brief.

## Fixed rules vs model work

| Tools (no model) | Skills (use a model) |
| --- | --- |
| Profile columns | Draft the Brief: map columns to roles |
| Rank questions by how much each answer changes the number | Answer a question by writing SQL, or ask which meaning you intended |
| Run Checks | |
| Guard SQL | |
| Build the Mosaic spec from the Brief | |

If no model is connected, drafting falls back to the Domain pack's column-name rules and marks every field as assumed. Everything except Q&A still works.

## Read-only SQL

All SQL from you or a model goes through `engine.guardedQuery`:

1. A second, empty DuckDB instance parses it with `json_serialize_sql`, which only accepts `SELECT` statements. It runs single-threaded because the threaded build can't load extensions, and it holds no data.
2. `core/sqlGuard` walks the parsed tree. Only `raw` and the pack's view are allowed. Table functions such as `read_csv`, and any file or URL, are refused.
3. Only then does the query run.

## Privacy

The model connection is classed as **local** if it points to `localhost`, `127.0.0.1` or a private network address, and as **cloud** otherwise. For a cloud connection, the prompt contains column names and types only. Sample values and statistics are sent only if you turn on "Share data values with this model". The Privacy panel shows exactly what was sent last time.

## Running a local model

- **LM Studio:** load a model, then run `lms server start --cors`. The default address is `http://localhost:1234/v1`.
- **Ollama:** run `ollama serve`. The default address is `http://localhost:11434/v1`.

7–14B instruct models are the target. On a 32 GB+ machine, 27–35B models give better SQL.
