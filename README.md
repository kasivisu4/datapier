# DataPier

**Try it:** https://kasivisu4.github.io/datapier/ · **Docs:** https://kasivisu4.github.io/datapier/docs/

Explore your own data with an agent that shows its working. Load a file and get a linked dashboard at once, then answer only the questions that change your numbers. Your data stays in the browser unless you choose to share it, and a local model does the language work.

- What changed in each version: [CHANGELOG.md](CHANGELOG.md)
- Terms: [CONTEXT.md](CONTEXT.md)
- Promises: [docs/pillars.md](docs/pillars.md)
- What v1 covers: [docs/v1-scope.md](docs/v1-scope.md)
- How it is built: [docs/architecture.md](docs/architecture.md)

## Run it

```bash
pnpm install
```

```bash
pnpm dev
```

Then open http://localhost:5178 and click **Use sample lending data**, or load your own. DataPier picks the Domain pack that fits your data; any table works with the generic pack.

## Load your data

| From | What works |
| --- | --- |
| Your computer | Drop in or choose a CSV, TSV, JSON, JSON Lines or Parquet file |
| A link | GitHub, Gist, Google Sheets, Google Drive, Dropbox, OneDrive, SharePoint, Box, GitLab, Bitbucket, Hugging Face, S3, Google Cloud Storage, R2, Azure, or a direct link. **Which links work?** on the start screen says how to copy each one |
| A sample | The bundled data, or three public files on GitHub |

A linked file goes straight from its website to your browser tab, so anyone with the link must be able to open it, and the website must let other sites read it (CORS). Some, such as SharePoint, usually don't: download the file and load it from your computer.

Files can be up to about 1 GB. A Parquet or JSON file can also hold at most 2.5 GB of data once unpacked, because a browser tab can't work with more; DataPier stops and says so. Times with a time zone are stored in UTC.

## Connect a local model

DataPier looks for a model server on the usual local ports when it starts. Any OpenAI-compatible server works.

- **LM Studio:** load a model, then run `lms server start --cors`.
- **Ollama:** run `ollama serve`.

Without a model you can still load data, settle the Brief, build the dashboard and use the SQL explorer. Only Q&A needs a model. Instruct models of 7–14B work; 27B+ models write better SQL. Reasoning models take 20–60 s per answer.

### Using a local model from the hosted site

The hosted site talks straight from your browser to the model server on your machine. Nothing goes through GitHub.

- LM Studio: start the server with `lms server start --cors`.
- Ollama: allow the site with `OLLAMA_ORIGINS=https://kasivisu4.github.io ollama serve`.

Some browsers block a public website from reaching `localhost`. If the model doesn't connect, run DataPier locally instead. The hosted site also runs DuckDB single-threaded, because GitHub Pages can't send the headers the multi-threaded engine needs.

## Let AI agents use it (MCP)

Claude and other MCP clients can read and change the dashboard you have open, with the same Tools and approvals as a connected model. The [docs page](https://kasivisu4.github.io/datapier/docs/#mcp) has the steps. To use the server from this repository instead of the published file:

```bash
claude mcp add --scope user datapier -- node "$PWD/mcp/datapier-mcp.mjs"
```

Then turn on **Let AI agents use this tab** in DataPier's menu. Agents see no values from your data unless you allow it.

## Share a dashboard

Click **Share**, sign in, and **Upload and create link**. This uploads a copy of your data: anyone with the link can open the dashboard and read every row, without an account, until you delete the link. Nothing is uploaded otherwise.

Links are stored in a Supabase project. To use your own, see [supabase/README.md](supabase/README.md).

## Other commands

| Command | What it does |
| --- | --- |
| `pnpm test` | Unit tests for the core, the SQL guard and the packs, plus a check that the core stays domain-neutral |
| `pnpm catalog` | Rewrite `src/docs/tools.json`, the list of Tools that the docs page and the MCP server read. Run it after changing a Tool |
| `pnpm typecheck` | TypeScript check |
| `pnpm build` | Production build in `dist/` |
| `pnpm sample` | Regenerate `public/sample/loans.csv` (synthetic, deterministic; also runs on install) |

`pnpm install` also generates the sample data, copies DuckDB's engine files into `public/duckdb/` and its `json` and `parquet` extensions into `public/duckdb-extensions/`. They are served exactly as shipped, and the app never downloads code while it runs. SQL that needs another extension fails with a message instead.

## Layout

```
src/core/      Brief, questions, SQL guard, privacy, personas, the Domain pack contract (pure TypeScript)
src/domain/    Domain packs: lending and generic. All domain terms live here.
src/engine/    DuckDB-Wasm: loading, profiling, guarded queries
src/spec/      Brief → Mosaic spec
src/llm/       OpenAI-compatible client and Skills
src/app/       App state and flow
src/ui/        React Panels
src/docs/      The docs page, and the generated list of Tools
mcp/           The MCP server: one file, no packages
prototypes/    Earlier single-file prototypes
```

## Release a version

1. Add the version and today's date at the top of `CHANGELOG.md`, and say what changed. The rules for choosing the number are at the top of that file.
2. Set the same number in `package.json`, then run `pnpm catalog`. `pnpm test` fails if the three disagree.
3. Push to `main`, then tag the commit: `git tag v0.2.0 && git push origin v0.2.0`.

## Add a Domain pack

Write a file in `src/domain/` that exports a `DomainPack` (see `src/core/pack.ts` and `src/domain/lending.ts`), then add it to `PACKS` in `src/domain/index.ts`.

## License

[Apache-2.0](LICENSE)
