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

The [docs](https://kasivisu4.github.io/datapier/docs/) explain the rest: [what you can open](https://kasivisu4.github.io/datapier/docs/guide/data.html), [connecting a model](https://kasivisu4.github.io/datapier/docs/guide/models.html) and [sharing](https://kasivisu4.github.io/datapier/docs/guide/share.html).

## Let AI agents use it (MCP)

Claude and other MCP clients can read and change the dashboard you have open, with the same Tools and approvals as a connected model. The [docs](https://kasivisu4.github.io/datapier/docs/guide/agents.html) have the steps. To use the server from this repository instead of the published file:

```bash
claude mcp add --scope user datapier -- node "$PWD/mcp/datapier-mcp.mjs"
```

Then turn on **Let AI agents use this tab** in DataPier's menu. Agents see no values from your data unless you allow it.

## Share a dashboard

Click **Share**, then **Upload and create link**. This uploads a copy of your data: anyone with the link can sign in with any account and read every row, until you delete the link. Otherwise data is uploaded only when you **Promote** a dashboard to your workspace, with just the columns you tick. An Engineer checks the draft and publishes it, and everyone in the workspace reads that version in **Brief**, with the name of who verified it.

To look around first, click **Try the demo** on the sign-in screen: made-up data, no account, and nothing is uploaded or kept.

Accounts, workspaces and links are kept in a Supabase project. To use your own, see [supabase/README.md](supabase/README.md). `pnpm dev` uses none unless you set one: nobody signs in, and what a workspace keeps is gone on reload.

## Other commands

| Command | What it does |
| --- | --- |
| `pnpm test` | Unit tests for the core, the SQL guard and the packs, plus a check that the core stays domain-neutral |
| `pnpm catalog` | Rewrite `src/docs/tools.json`, the list of Tools that the docs and the MCP server read. Run it after changing a Tool |
| `pnpm docs:dev` | The docs site with live reload, for writing `@guide` comments |
| `pnpm typecheck` | TypeScript check |
| `pnpm build` | Production build in `dist/`, with the docs in `dist/docs/` |
| `pnpm sample` | Regenerate `public/sample/loans.csv` (synthetic, deterministic; also runs on install) |

`pnpm install` also generates the sample data, copies DuckDB's engine files into `public/duckdb/` and its `json` and `parquet` extensions into `public/duckdb-extensions/`. They are served exactly as shipped, and the app never downloads code while it runs. SQL that needs another extension fails with a message instead.

## Layout

```
src/core/      Brief, questions, SQL guard, privacy, workspaces, the Domain pack contract (pure TypeScript)
src/domain/    Domain packs: lending and generic. All domain terms live here.
src/engine/    DuckDB-Wasm: loading, profiling, guarded queries
src/spec/      Brief → Mosaic spec
src/llm/       OpenAI-compatible client and Skills
src/app/       App state and flow
src/ui/        React Panels
src/docs/      Makes the docs from the code: @guide comments, facts and the list of Tools
docs/site/     The docs' theme and pictures (VitePress). Its pages are generated
mcp/           The MCP server: one file, no packages
prototypes/    Earlier single-file prototypes
```

## Change the docs

Don't write pages. Each section is a comment above the code it explains, and the syntax is at the top of `src/docs/guide.ts`:

```ts
/** @guide charts 10 Kinds of chart
 * {{kinds}}
 *
 * [[+ Add chart]] on the dashboard makes a new one.
 */
```

`{{kinds}}` is filled in from the app's own list, and `pnpm test` fails if the app has no `+ Add chart` any more.

## Release a version

1. Add the version and today's date at the top of `CHANGELOG.md`, and say what changed. The rules for choosing the number are at the top of that file.
2. Set the same number in `package.json`, then run `pnpm catalog`. `pnpm test` fails if the three disagree.
3. Get both into `dev` with a PR. Merging into `dev` deploys nothing.
4. Have a local build of `dev` pass the blind desktop review. [The SDLC](docs/sdlc.md#4-blind-desktop-review-before-the-release) says how.
5. Open a `dev -> main` release PR. Merge it only when Kasi explicitly approves; the merge deploys GitHub Pages.
6. Tag the merge commit on `main`: `git switch main && git pull`, then `git tag v0.2.1 && git push origin v0.2.1`.

## Add a Domain pack

Write a file in `src/domain/` that exports a `DomainPack` (see `src/core/pack.ts` and `src/domain/lending.ts`), then add it to `PACKS` in `src/domain/index.ts`.

## License

[Apache-2.0](LICENSE)
