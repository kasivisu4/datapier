---
name: verify-datapier
description: Drive the real DataPier web app (charts, tile menus, prompts, Undo, AI agents over MCP, the docs site) in its own headless Chrome on the sample loans, and check what is drawn against the CSV. Use after changing chart drawing, chart specs, measures, Tile facts, the tile menu, prompt rules or the dashboard, or when a chart "doesn't work" with some option.
---

# Verify DataPier

DataPier is a single-page web app: React, Mosaic charts, DuckDB in the browser. Accounts, workspaces and share links use Supabase, and runs use a stand-in for it on this machine. Run every command from the repo root.

There are two layers. Run both after a chart change:

| Layer | Command | Covers | Time |
| --- | --- | --- | --- |
| SQL and chart specs | `pnpm test` | Every combination of menu options for all four charts, on the real CSV in DuckDB (`src/spec/loans.matrix.test.mjs`) | 1 s |
| The app on screen | `node .claude/skills/verify-datapier/drive.mjs matrix` | 156 combinations, clicked in the real menus and measured from the drawn marks | 1 min |

Expected numbers come from `scripts/loans-truth.mjs`, which reads the CSV with no app code. Never copy an expected number from the app.

## Launch

Needs Node 22+, `pnpm install` done once (it also generates `public/sample/loans.csv` and `public/duckdb`), and Chrome. Set `CHROME_PATH` if Chrome isn't found.

You never start the app by hand: each command starts its own dev server on a free port and its own Chrome with an empty profile, loads the sample, waits until no chart is a sketch, and stops both at the end. Model servers are blocked, so the Brief is always drafted by the fixed rules and the numbers don't vary. Runs can go side by side, and never touch a dev server or tab the user has open on port 5178.

## Doctor

```bash
node .claude/skills/verify-datapier/drive.mjs doctor
```

Run it first, and whenever a result looks odd. It prints three `ok` lines, ending in `dashboard shows 56,371 loans, as the CSV says`. If that count is wrong, the sample or the drafted Brief has changed: update `loans-truth.mjs` on purpose, not to make a run pass.

## Drive

```bash
node .claude/skills/verify-datapier/drive.mjs matrix
node .claude/skills/verify-datapier/drive.mjs matrix --chart grade
node .claude/skills/verify-datapier/drive.mjs files
node .claude/skills/verify-datapier/drive.mjs datasets
node .claude/skills/verify-datapier/drive.mjs dashboard
node .claude/skills/verify-datapier/drive.mjs bench [--rows 1000000,10000000] [--loads 3] [--single-thread]
node .claude/skills/verify-datapier/drive.mjs loading
node .claude/skills/verify-datapier/drive.mjs palettes
node .claude/skills/verify-datapier/drive.mjs people
node .claude/skills/verify-datapier/drive.mjs products
node .claude/skills/verify-datapier/drive.mjs publish
node .claude/skills/verify-datapier/drive.mjs govern
node .claude/skills/verify-datapier/drive.mjs discussion
node .claude/skills/verify-datapier/drive.mjs datalayer
node .claude/skills/verify-datapier/drive.mjs sources [--dark]
node .claude/skills/verify-datapier/drive.mjs read
node .claude/skills/verify-datapier/drive.mjs own
node .claude/skills/verify-datapier/drive.mjs story [--dark]
node .claude/skills/verify-datapier/drive.mjs demo [--dark]
node .claude/skills/verify-datapier/drive.mjs share
node .claude/skills/verify-datapier/drive.mjs agents
node .claude/skills/verify-datapier/drive.mjs docs
node .claude/skills/verify-datapier/drive.mjs show --chart grade --set "Values=vs average,Scale=Log"
node .claude/skills/verify-datapier/drive.mjs steps "menu Default rate by grade" "click Dots" "see ┄ Average 5.58%" "shot dots"
```

- `edit` clicks through every control of a chart's options on a small file and compares tables, marks and titles with numbers worked out from its rows. Use it after changing `core/chartEdit.ts`, `ui/ChartEditor.tsx` or `chart.update`.
- `zoom` checks date labels on bars, and zooming in and out of dates and numbers with real double-clicks, clicks and drags. Use it after changing `core/drill.ts`, `core/period.ts`, `ui/zoom.ts` or `spec/dress.ts`.
- `palettes` picks each palette in Settings, in light and dark: what charts are drawn in, a clicked bar and the ones it dims, groups, a color chosen by hand, a reload. It leaves a picture of each. Use it after changing `--chart-*` in `index.css`, `app/theme.ts` or `markPicked`.
- `loading` watches every frame from choosing a file to the last chart: the dashboard is there at once, no card is empty, a slow model's draft is waited for and used, Stop puts a half-made change back, and a model that isn't loaded is explained, with Retry. Use it after changing `app/store.ts`, `llm/client.ts`, `ui/Sketch.tsx` or the start page.
- `smooth` drags across a histogram and writes down every frame of the other charts: no blanks, no reordering, few axis changes, and the right count at the end. Use it after changing `ui/smooth.ts`, `ui/Charts.tsx` or anything that appears while a selection is active.
- `matrix` runs Chart × Values × Scale in full, with each other option on top. Use it after any change to drawing.
- `layout` grows, fills, drags and pulls charts by hand. Use it after changing `spec/arrange.ts`, `ui/drag.tsx` or the `layout.*` Tools.
- `files` loads Parquet, JSON, CSV and links in both engines, and checks what is refused. Use it after changing how data is loaded.
- `datasets` opens Hugging Face datasets from their page: the examples, the part picker, the row cap, refusals and an agent opening a part. It needs the internet. Use it after changing `src/core/hfDataset.ts`, the start page or `loadParquetLinks`.
- `people` signs in, saves to the account, comes back on another computer, invites someone and changes their role. The stand-in runs the real `supabase/migrations`. Use it after changing `app/workspace.ts`, `app/autosave.ts`, `app/cloud*.ts`, `ui/Welcome.tsx`, `ui/Workspace.tsx` or a migration.
- `products` promotes the sample, reads the uploaded file for columns that were left out, and opens, changes, submits and deletes the draft. Use it after changing `spec/promote.ts`, `app/products.ts`, `ui/Promote.tsx`, `ui/Product.tsx` or a migration.
- `publish` keeps a question, submits a draft, sends it back with a note, opens it in Explore, promotes corrected data in its place and submits it again, checks and previews it, publishes it, looks at it read-only in Build, and makes the next version on the same data and on new data. Use it after changing `ui/Checking.tsx`, `ui/VersionReview.tsx` or `core/reviewArtifact.ts` as well.
- `govern` writes a cleaning query, is stopped by its flags, overrides them as an Owner, requires a different reviewer, sends a reader's question to Build and back, shows what is new since a visit, and exports the compliance packet. Use it after changing `core/flags.ts`, `core/silver.ts`, `core/packet.ts`, `engine/cleaning.ts`, `app/governance.ts` or `ui/Flags.tsx`.
- `datalayer` checks the PII marks and counted or estimated distinct values in Build, a shared measure, a data contract, an expiry date, and Refresh from a new file and from a link. Refresh from ClickHouse needs a server and isn't driven. Use it after changing `app/refresh.ts`, `app/contracts.ts`, `app/measures.ts`, `app/expiry.ts`, `core/distinct.ts`, `core/personal.ts` or their screens.
- `sources` opens three yearly files at once, combines them, looks up a fourth, is refused for a repeated key and fixes it in Build's Pipeline & Sources tab, saves sources to the workspace, checks that a Viewer can list and download none of them, reloads, and opens one again. Use it after changing `core/pipeline.ts`, `core/combine.ts`, `engine/pipeline.ts`, `app/sources.ts`, `app/autosave.ts`, `ui/Sources.tsx`, `ui/Pipeline.tsx`, `ui/Datasets.tsx` or the registry's migration.
- `discussion` has a Viewer mention an Engineer on a chart, attaches a chart card, watches the Engineer's bell change without a reload, opens the card, and checks that a Viewer sees nothing of a draft's thread. Realtime is `fake-realtime.mjs`, so nothing here says how Supabase's own behaves. Use it after changing `app/discussion.ts`, `app/live.ts`, `app/cards.ts`, `core/discussion.ts`, `ui/Discussion.tsx`, `ui/Bell.tsx` or `ui/Presence.tsx`.
- `read` opens a published version as a Viewer without a model, and checks its numbers, its trust lines, its link, and that an altered file isn't opened.
- `own` is an Owner's side: going public, withdrawing, deleting data, the audit log and deleting the workspace, each refused to the other roles.
- `demo` is the app without an account, from the sign-in screen to a published dashboard, and checks that nothing reaches the project and that leaving asks first.
- `story` is Phase 2 as its people live it: an Analyst promotes, an Engineer previews and publishes, a Viewer reads the same numbers without a model, then asks a stand-in one.
- `share` makes a link, opens it as someone else, compares the charts and deletes it, against `fake-cloud.mjs`.
- `agents` starts the real MCP server twice, as two agents would, and checks what they see, change, must ask for and may not do. Use it after changing `mcp/`, `app/agents.ts`, `app/prompt.ts` or `core/catalog.ts`.
- `docs` opens every page of the docs site at two widths, and checks its pictures, search and links to the app. With `--pictures` it first takes the pictures again, into `docs/site/public/`: look at each before committing it. Use it after changing `docs/site/`, `src/docs/` or a part of the app the pictures show.
- `show` runs one combination, with before and after pictures. Use it to reproduce a report.
- `steps --file <your.csv>` opens that file instead of the sample, and `--brief "Main measure=Price|Main category=Region"` picks its Brief columns first. Use it when a problem shows only on someone's own data.
- `steps` runs any user journey: `click <button words>`, `menu <chart title>` (its options, on the Data tab), `tab <Data, Mark, Style, Filter>`, `set <box> | <value>` (on the open tab, e.g. `set Axis ends at | 5`), `theme <dark, light>`, `prompt <text>`, `drag <chart> | <left, right, above, below, middle> | <chart>` (or `| space | <which>`), `hold` (a drag that doesn't let go), `pull <chart> | <right, bottom, corner> | <pixels>`, `alone` (a pull that must change no other chart's size), `spaces <n>` (empty spaces), `arranged` (cards sit properly), `tug` (a pull that doesn't let go), `focus <chart> | <right, bottom>` (an edge, for `key ArrowRight`), `widths <A 60 / B 40>`, `brush <chart>` (select its middle), `bar <chart> | <number>`, `pick <drop-down> | <choice>`, `retype <old> => <new>` (in the Spec editor), `key <name>`, `rows <A + B / C>` (full rows), `see <text>`, `gone <text>`, `shot <name>`.

Add `--single-thread` to use the engine the published site uses. Add `--height 1900` to picture the whole dashboard at once, or `--width 700` for one column.

Exit code 0 means every check passed. For each combination, `matrix` and `show` check that:

- marks end where their values say they should, and stay inside the chart;
- the number of marks, their order and their labels are right;
- no card covers another, floats or leaves the page, and plots of cards side by side with the same height are level;
- the average line is labelled with the right value and sits at it;
- with "vs average", marks are on the correct side of the zero line, and the legend prints the right average;
- the menu shows the option that was picked, the card says when categories are left out, and the console has no errors.

Journeys for each feature are in [features/README.md](features/README.md).

## Evidence

Each run prints `Evidence: <folder>`: by default a new folder under the system temp folder, `verify-datapier/<time>/`. Pass `--out <dir>` to choose one. It holds `results.json` or `steps.json`, a picture per chart, and `FAIL-*.png` for each failure.

- Look at the pictures, not only the exit code. If the driver and the picture disagree, find out which one is wrong before changing either.
- Drive the menus and the prompt box. Don't import app modules into the page: a second copy of `duckdb.ts` takes over the page's database connection, and charts go blank.
- A new check must fail on the bug it is for. Put the bug back once to see that.

## Cleanup

Commands stop what they started, on failure and on Ctrl+C too, and delete the Chrome profile. Evidence stays. If a run was killed with `kill -9`, find leftovers with `pgrep -fl verify-datapier-chrome` and stop only those process ids.
