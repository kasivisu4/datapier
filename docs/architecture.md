# Architecture

How v1 is built. The scope is in [v1-scope.md](./v1-scope.md) and the terms are in [CONTEXT.md](../CONTEXT.md).

## Shape

DataPier v1 is a web app that runs on your own machine. You start it with `pnpm dev` and open it in a browser. All the data work happens in that browser tab, and the only other connection is to the model you choose.

```
browser tab
├─ UI (React)                 canvas, prompt bar, Brief rail, Panels, Personas
├─ core/ (pure TypeScript)    Brief, questions, SQL guard, the Domain pack contract: no DOM, no I/O
├─ domain/                    Domain packs: lending, plus a generic pack for any data
├─ engine/ (DuckDB-Wasm)      loads files, profiles, runs SQL in a Web Worker
├─ spec/                      catalog charts → Mosaic spec → linked charts (vgplot)
└─ llm/                       OpenAI-compatible client ──► LM Studio / Ollama / cloud
```

## The screen

The dashboard is the canvas and gets the full width. Everything else stays out of its way until needed:

- **Top bar:** the file, the panels (Dashboard, Summary, Trust, SQL, Profile, Spec, Privacy), Undo, and one settings menu. The menu holds the model, the Domain pack, View as (Persona) and the Logs.
- **Brief rail:** the Brief is open beside the canvas while you answer the build questions, and folds into a narrow rail once the dashboard is built. Folded, it still shows how many fields are confirmed, assumed and open.
- **Before the build:** the questions that change the numbers most sit in the middle of the screen, where the dashboard will appear.
- **Prompt bar:** at the bottom of the canvas. On its left is Question mode, which sets how much the model may change without asking. Replies to the latest prompt (a short message with Details, a Proposal, a choice, or an answer card) pop up just above it and can be closed. The whole conversation opens from History as a panel docked beside the canvas, so the canvas and its bar make room instead of being covered. `/` jumps to the bar.
- **Aiming at a chart:** clicking a chart's title aims the prompt bar at it. A chip in the bar shows which chart, and Esc lets go. The chart body keeps its clicks for cross-filtering.
- **Charts:** a chart's readability fixes fold into one badge ("2 fixes") with Apply, Apply all and dismiss. The "⋯" menu holds the hand controls. A chart is drawn at its card's real width, measured live, and the dashboard uses two columns only when two charts fit side by side. A full-width chart takes its own row and is drawn taller. Category labels get as much room as the longest one needs (from Tile facts), up to 200px.
- **Color:** the interface is ink on warm paper: near-black for actions, warm grays for chips and selection. Color is kept for data and status. Charts use one data color, `#4381b8`, a slightly deepened steelblue, checked with the data-viz palette validator: inside the lightness band, OKLCH chroma at least 0.10 so it reads as data rather than gray, and at least 3:1 contrast on the page. The validator ruled out a pure gray, because it reads as "not data".

## Chart style

Every chart is drawn by `spec/buildSpec.ts`, and all of its axes are decided in one place, `spec/axes.ts`. A chart says what each axis measures: a `count`, a `quantity`, `time`, or a `category`, and whether it is log. `axis()` turns that into Observable Plot options. We considered patching each chart type instead, but then every chart makes its own axis choices and they drift. That drift is how a log histogram ended up with crowded ticks.

- **Linear and time axes keep Plot's choice.** Plot, like D3, asks the scale for about one tick per 35px (y) or 80px (x), and its time format adapts ("1960 … 2020", or months within a year). We set no format of our own.
- **Log axes** (symlog, so zeros still draw) get ticks at powers of ten, from 0 to the first power at or above the axis maximum, thinned so labels stay at least 28px apart. Plot's own symlog ticks are evenly spaced numbers, which bunch at the top. Plot doesn't remove ticks outside the axis, so the range is set explicitly from the maximum in Tile facts. For a histogram that maximum is the row count, since no bar can hold more.
- **Number labels** stay plain (1,000; 150,000) until an axis passes a million, then become compact (2.5M). Plot formats all ticks with one shared SI prefix, so compact labels at smaller sizes would print 1 as "0k".
- **Category axes** show names only, with no tick marks or grid.
- **Marks** use the one data color. Bars are flat, with a 2px gap between neighbours. Lines are 2px without a dot on every point. Every mark has a hover tooltip (`tip: true`). Gridlines run only along the value axis. Tick labels use tabular numbers, and axis titles are one step darker than tick labels (`index.css`).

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

## Changing anything with a prompt

Status: built, in six steps: the Tool registry, the Layout with one undo history, Tile facts with suggestions, prompt rules, the Tool index with the run loop, and Brief and SQL Tools in the run with Proposals. Still designed only: tile views that need SQL ("Other" buckets, axis ranges, filters, splitting multi-value columns). One prompt box replaces the Q&A box. Every action in DataPier is a Tool, and the model can call any Tool that a person can, except a few that only a person may use. Question mode decides how much the model may change on its own and how much it proposes for you to approve.

### What this fixes

On real files the first dashboard is often unreadable, and today nothing but the Brief can change it. With a file of AI models, for example:

- **Too many categories.** A column that holds several values per row (`Highly cited,SOTA improvement`) makes hundreds of bar labels.
- **A squashed timeline.** A few rows from the 1950s push all recent data into the last tenth of the axis.
- **A skewed histogram.** A few huge values put almost every row in one bar.
- **Unreadable labels** on the x axis.

Each of these is one small change. You should be able to ask for it in plain words, accept it as a suggestion, or let the model fix it on its own.

### Decisions

| Question | Considered | Chosen | Why |
| --- | --- | --- | --- |
| What does a prompt change? | The generated Mosaic spec, patched as JSON | Two records, the **Brief** and a new **Layout**, through typed Edits | A spec patch needs the model to know Mosaic, breaks when the Brief rebuilds the spec, and can change SQL without a label. |
| What can the model call? | A fixed set of prompt-only tool groups | **Every Tool in the app**, the same ones the buttons call | One way to do each task. A button and a prompt can't drift apart, and a Tool added by an Extension is available to the model with no other change. |
| How does it reach many Tools without a huge prompt? | Every schema every time; or a routing call that picks a group first | **Retrieve the likely Tools in the browser, load only their schemas, and let the model search for more** | The same idea as tool search with deferred loading in current agent stacks, done without native tool calling so local models can use it. Simple prompts take one model call, and the prompt has a measured budget. |
| Who decides what applies? | Fixed per Tool: Brief waits, Layout applies | **Question mode** sets it per kind of effect | You choose between keeping a human in the loop and giving the model more power, with one setting you already know. |

### Every action is a Tool

Today the store has one function per action (`setField`, `pinSql`, `setPersona`, `ask`…) and the UI calls them directly. After this change, each action is a Tool in a registry, and both the UI and the model call it through one function:

```ts
run(toolId, args, by: 'user' | 'model')
```

```ts
type Effect = 'read' | 'view' | 'meaning'

interface Tool<A = unknown> {
  id: string                         // 'tile.scale'
  group: string                      // 'tile'
  summary: string                    // one line; indexed for retrieval
  keywords: string[]                 // words and example phrases people use for it, also indexed
  args(ctx: ToolContext): JsonSchema // enums filled from real columns, Tiles and the Chart catalog
  effect: Effect
  /** false: only a person may call it. It never appears in the model's catalog. */
  model: boolean
  run(args: A, ctx: ToolContext): { edits?: Edit[]; observation?: Observation }
}
```

- **`read`** Tools look and change nothing: profile a column, read Tile facts, run a guarded query, list Check results.
- **`view`** Tools change the Layout: how things are shown, and which Tiles and Panels are there. Numbers stay the same. A Tile filter is a view change that labels its Tile "filtered".
- **`meaning`** Tools change the Brief, so they can change numbers: set a field, add a Definition, split a multi-value column, exclude rows, switch the Domain pack.

**Only a person** may: confirm a field, load a file, change model or privacy settings, change Question mode, and undo. These Tools have `model: false`, so the model never sees them. This keeps the trust rule that only a user action confirms a field, whatever Question mode you choose.

Tools live in `src/tools/<group>.ts`. Extensions add Tools the same way.

| Group | Tools | Effect |
| --- | --- | --- |
| `data` | profile a column, Tile facts, run a guarded query, list Check results | read |
| `brief` | set a field, add a Definition (a guarded SQL expression), split a multi-value column, exclude rows, switch the Domain pack | meaning |
| `questions` | skip a question, build with the current assumptions | view: skipped fields stay marked assumed |
| `tile` | chart type, encoding, aggregate, top N with "Other", sort, scale, axis range, labels, title, size, filters | view |
| `layout` | add, remove, reorder, show or hide Tiles; pin a temporary Tile; open a Panel; switch Persona | view |
| `sql` | set the SQL explorer's text, run it, pin the result as a SQL tile | view |

There is no separate "answer" or "explain" Tool. To answer a question, the model writes SQL, runs it with `data.query`, and adds the result with `layout.addTile` as a temporary Tile. To explain, it reads what it needs and says it in its final message.

### Two records, one writer

Status: built (step 2).

```
person (buttons) ─┐
                  ├─► run(tool) ─► Edits ─► commit() ─┬─► Brief  (meaning) ─► view SQL ─┐
model (prompt)  ──┘                                   └─► Layout (view) ────────────────┴─► buildSpec ─► Mosaic
```

- **Brief** stays as it is: it decides what the numbers mean, and compiles to the view.
- **Layout** holds the dashboard's Tiles: their order and how each is drawn. It never changes what a number means. (Tile filters, once built, will be the one labelled exception.)
- **`commit(edits)`** in the store is the only function that writes either record. So there is one undo stack and one log. The store keeps one history of `{ brief, layout }` snapshots; several Edits in one call are one undo step, and impact numbers never create one. The Undo button sits in the top bar, because it covers the dashboard as well as the Brief.
- Which Panel is open and the Persona are navigation, not history: they are Tools, but undo doesn't step back through tab clicks.
- Rows behind SQL and answer Tiles (`tileData`) are results, not Layout. They are re-run after a Brief change or when undo brings a Tile back, and never stored in the history.

In `core/layout.ts` and `core/edit.ts` (pure, no DOM):

```ts
type TileSource =
  | { kind: 'brief'; chartId: string }                               // from pack.charts(brief); follows the Brief
  | { kind: 'sql'; sql: string }                                     // you wrote it; outside the Brief
  | { kind: 'answer'; sql: string; question: string; uses: string[] } // from a question; reads the Brief's view

interface TileView {
  title?: string; hidden?: boolean; size?: 'half' | 'full'
  scale?: 'linear' | 'log'          // drawn as symlog, so zeros still show
  topN?: number                     // largest N categories
  sort?: 'value' | 'label'
  labels?: 'auto' | 'rotate' | 'hide'
  chart?: 'line' | 'bar' | 'table' | 'number'   // SQL and answer tiles only
}

interface Tile { id: string; source: TileSource; view: TileView }
interface Layout { tiles: Tile[] }   // only Tiles you placed or changed

type LayoutOp =
  | { type: 'view'; tile: string; patch: TileView }
  | { type: 'add'; tile: Tile } | { type: 'remove'; tile: string }
  | { type: 'move'; tile: string; to: number }

type Edit = { on: 'brief'; action: BriefAction } | { on: 'layout'; op: LayoutOp }
```

The dashboard draws `resolveTiles(layout, chartIds)`: stored Tiles in their order, plus every pack chart you never touched, placed after the pack chart before it. So a fresh Layout is empty and costs nothing. Tiles are keyed by id, so settings survive Brief changes. If the Brief stops building a chart, its Tile is left out but kept, and its settings come back with the chart. A pack chart can be hidden but not removed, because the Brief would build it again.

`TILE_OPTIONS` in `spec/buildSpec.ts` says which settings each catalog chart can draw. The tile menu and the `tile.*` Tools both read it, so neither offers a setting the chart ignores.

`Pin` is gone: a pinned SQL result or answer is a Tile. A question's result still lives in the chat until the run loop (step 5) makes it a temporary Tile; its Tile id is `answer_<id>`, so the chat knows whether it is pinned.

**Not built yet**, because each needs SQL rather than a drawing option: top N with an "Other" bucket, axis ranges, tile filters, splitting a multi-value column, and changing a pack chart's catalog type. They will compile to a small per-tile view, `tile_<id>`, which reads only the Brief's view, so a Tile can regroup or filter rows but never reach past the Brief to `raw`.

### Drawing a Tile

`buildSpec(pack, brief, tiles, width)` turns each visible Tile into a Mosaic spec, in Tile order. Drawing settings map straight to Mosaic options: `symlog` scales, `sort: { x: '-y', limit: N }` for top N, `xTickRotate` or `xAxis: null` for labels. Half-width charts pair up in a row; a full-width chart takes its own row.

### A prompt is a run

A prompt starts a **run**: a short loop in which the model calls Tools until it is done. The run works on a draft copy of the Brief and Layout, so its `read` Tools see its own changes, and nothing reaches the dashboard until the run ends.

### Many Tools, small prompts

Status: built for the `data`, `answer`, `brief`, `tile`, `layout` and `sql` groups (`RUN_GROUPS`). The `questions` group stays out: the prompt box only appears after the build. `brief.switchPack` is person-only, because it redrafts the Brief and resets the Layout, which no Proposal can hold back.

DataPier will have dozens of Tools now and hundreds once Extensions add theirs. Sending every schema every time would cost far more than a 7–14B model's useful context, and accuracy drops as the list grows: in the RAG-MCP study, picking the right tool from a large set went from 14% with every tool in the prompt to 43% when tools were first retrieved. Current agent stacks handle this the same way: the model sees names and one-line summaries, and full schemas load only when needed (Claude's tool search with `defer_loading`, MCP clients that load tools on demand, Agent Skills' progressive disclosure). Those features rely on a provider's native tool calling, which local servers don't do reliably, so DataPier does the same thing itself, in the browser, before each model call.

```
prompt ─► 1. rules (no model) ──matched──────────────────────────────► calls ─┐
             │ no match                                                        │
             ▼                                                                 ▼
          2. retrieve: score every Tool against the prompt (BM25, in the tab)  draft ─► Question mode ─► apply, or a Proposal
             │   + Tools pinned by scope (the Tile you typed on)               ▲
             ▼                                                                 │
          3. step: core Tools + top-k schemas + names of the rest ─► calls ─► results ─► … done
                      └─ the model can call tools.search(query) to load more ─┘
```

1. **Rules first.** Common phrases map to Tool calls with no model: "top 10", "log scale", "sort by value", "rotate labels", "full width", "hide this", "as a table", "make it readable". They are fast, free and predictable, and work with no model connected. See "Prompt rules" below.
2. **Retrieve before asking.** Every Tool has an id, a one-line summary and a few keywords and example phrases. A BM25 index over those, built once in the tab, scores the prompt against every Tool in under a millisecond. The top 6 get their full schemas into the first call. A prompt typed on a Tile also pins that Tile's `tile` and `data` Tools. So most prompts need no separate "pick tools" call: a simple change takes one model call.
3. **The model can look for more.** Retrieval is sometimes wrong, and a weak retriever can do worse than none, so it never has the last word. The first call also lists the **names** of every other Tool, grouped (about 3 tokens each), and one core Tool, `tools.search(query)`, which loads up to 4 more schemas for the next step. Finishing is part of every reply: `done` and a `message`.
4. **Calls.** Each reply is `{ calls, done, message }`, with at most 4 calls. It is constrained by a JSON schema in which each call is one of the loaded Tools with its own argument schema (`anyOf`, one branch per Tool, keyed by a `const` tool id). It goes through the existing `chatJson`, so it works the same on LM Studio, Ollama and cloud servers. The argument schemas go in `response_format`, which servers turn into a grammar rather than prompt text, so the prompt itself carries only one-line signatures. A list lets the model make several changes in one step instead of one round trip each.
5. **Results.** Each call's result (Edits applied to the draft, a short observation, or a validation error) is added, and the loop continues.

**The budget** is set per model from its context size, and every step is measured before it is sent:

| Part | Budget (8k-context model) | How it stays small |
| --- | --- | --- |
| Fixed instructions | 400 tokens | Written once; first in the prompt, so the server's prompt cache reuses it |
| Loaded schemas | 1,500 tokens, at most 8 Tools | Short descriptions; an enum longer than 30 values becomes a string checked by the Tool; least recently used schemas unload first |
| Names of the other Tools | 400 tokens | Names only, grouped. Past that, groups are listed instead of names |
| State | 500 tokens | One line per Tile and per Brief field; only the columns the loaded Tools need |
| Results so far | 800 tokens | Each observation capped; older steps shrink to one line ("set tile 3 scale → log: ok") |
| Prompt and reply | the rest | At most 6 steps per run |

If a step would go over, the oldest results shrink first, then the least recently used schemas unload. The Logs show each step's token count by part, so a growing prompt is visible.

**What the model sees from `read` Tools** follows the privacy rule. A local model gets small results (at most 20 rows, aggregated where possible). A cloud model gets only the shape of a result (row count, column names and types, or the error) unless you turned on "Share data values with this model". The Privacy panel lists what each run sent.

**Guards for small models.** The instructions say to call only a Tool that does what was asked, and to say plainly when none does. They also list what isn't built yet (axis ranges, filters, splitting values, changing a built-in chart's type), so the model can say so instead of reaching for a Tool that only sounds similar. A repeat of a call that already succeeded is skipped, and a step that only repeats ends the run.

**In practice**, with qwen3.6-35b-a3b on LM Studio, a step is about 450 tokens. Questions, multi-change requests ("clean up the notability charts and put the distribution first") and renames finished in one or two steps.

**Measured, not assumed.** A test set of prompts, each with the Tools it should use, runs against the index without a model. It reports how often the right Tool is in the top 6, so a new Tool with a vague summary fails a test instead of confusing the model later. It is `src/tools/toolIndex.test.ts`: 25 prompts today, each finds its Tool in the top 6, and at least 60% find it first. Embeddings from the local server can replace or join BM25 later if this number is too low.

### Prompt rules

Status: built (step 4).

`core/promptRules.ts` holds fixed rules, with no model. `matchRules(text, tiles, target?)` finds every rule in the prompt, so "top 15 and rotate labels" is two calls. It then decides:

- **Whole prompt explained.** After the matched phrases are removed, every word left must be filler ("please", "show", "the", "chart"…) or name a Tile ("…on average hardware"). If any word is left over, the rule does not fire and the prompt goes to the model. So "top 10 by revenue in 2020" or "start the timeline in 2010" never half-applies. The rule never drops the part of a request it doesn't understand.
- **Which Tile.** A prompt typed in a Tile's menu targets that Tile. Otherwise, the Tiles named in the prompt, or else all Tiles, are narrowed to those that can draw the change (from `TILE_OPTIONS`). If one is left, it runs. If several are left, the chat asks "Which chart…?" with a button for each Tile and "All of them". If none is left, it says so.
- **Who acts.** Rules call `view` Tools only, as the caller `rule`, through `prompt()` in `src/tools/`. All calls from one prompt are one undo step (the store's `inOneStep`). The chat then says what changed and where.

Prompts the rules don't explain still go to today's Q&A until the run loop exists.

### Question mode decides who applies

Question mode already says how much the model asks before building. It now also decides what happens at the end of a run, for each kind of effect:

| Effect | Grill | Hybrid (default) | Auto |
| --- | --- | --- | --- |
| read | runs | runs | runs |
| view | proposed | applied | applied |
| meaning | proposed | proposed | applied, marked **assumed** |

- **Applied** Edits go through `apply()` as one undo step for the whole run, and the run is logged with every call it made.
- **Proposed** Edits make a **Proposal**: a card listing every Edit in the run, with the headline number before and after for each `meaning` Edit. You can untick any Edit; the rest are validated again and applied together. Approving a `meaning` Edit is your action, so its field becomes confirmed.
- **In Auto**, the model changes the Brief on its own, but those fields stay **assumed**, and the dashboard's assumption warning lists them. More power for the model never makes a number look confirmed.

A run that mixes effects is applied or proposed as a whole, so a view change that depends on a proposed Brief change never applies without it.

**As built:**

- **Recording.** A run's Tool calls act on the live dashboard inside one undo step (`inOneStep`). The store records the Edits each call commits (`recordEdits`), so the run knows exactly what each call changed.
- **Approval follows what changed, not what a Tool is called.** A call whose Edits touch the Brief counts as `meaning`, one that touches only the Layout counts as `view`, and opening a panel counts as neither. `needsApproval(mode, effects)` then decides.
- **The Proposal.** If approval is needed, the store puts back the history from before the run. The chat lists each changed call in plain words, written against the Brief before the run ("Main category: name → notability"), each with a box to leave it out. A Brief change is marked "changes numbers" and shows the pack's headline number before and after (`headlineFor`, the same metric the build questions use). When that number doesn't move, the card says so: the charts regroup.
- **Applying.** Apply replays the chosen calls' Edits as one undo step, and only if the dashboard hasn't changed since. A model's Brief value becomes **confirmed** when you apply it, because approving is your action (`approveEdits`). In Auto, Brief changes apply at once and stay **assumed**, and the reply says so.
- **Failures.** If a run fails partway in Grill, its changes are put back.

### Tile facts: one source for suggestions and prompts

Status: built (step 3).

`core/tileFacts.ts` holds fixed rules, with no model. After each build and each Brief change, the store runs one small query per pack chart over the Brief's view (`factsQuery`) and keeps the result as `tileFacts`, keyed by Tile id:

- **Category charts:** how many categories there are, the longest label, the share of rows whose category lists several values (`,` `;` or `|`) with an example, and how skewed the plotted values are (largest over median).
- **Histograms:** the share of rows in the lowest twentieth of the range.
- **Timelines:** the first and last date, and where the data gets dense, if that is well after the first date.

`suggest(type, facts, view)` turns facts into fixes. It looks at how the Tile is drawn now, so a fix you already applied or dismissed is not offered again:

| Fact | Suggestion | Effect | Built |
| --- | --- | --- | --- |
| More than 25 categories | None: drawn as the largest 25 by default, with "The 25 largest of N categories. Show all" on the card | view | default |
| A few values at least 50 times the median, or 80% of a histogram's rows in its lowest bar | Use a log scale | view | yes |
| More than 8 labels longer than 8 characters along the bottom | None: drawn as sideways bars, so every name sits level. Turned labels remain a choice | view | default |
| 30% or more of rows list several values | Count each value separately | meaning, because it changes counts | shown as a notice; the fix is not built |
| Dates spread over decades, dense only recently | Start the axis where the data gets dense | view | measured only; no suggestion until axis ranges exist |

Readable defaults beat suggestions. Anything that has one clear fix is drawn that way from the start, and the card says what was done. Suggestions are kept for judgment calls: a log scale, and splitting values. `topN: 0` means you chose to see every category, so the default cap no longer applies. The thresholds are in `LIMITS` (suggestions) and `DEFAULT_TOP` / `rotates` (drawing).

Suggestions are Tool calls, so the buttons and the model use the same path:

- **`data.tileFacts`** (read) returns each Tile's facts and suggestions in a few lines. This lets the model see what is wrong without seeing the data.
- **`tile.applySuggestions`** (view) applies the fixes for one suggestion, one Tile, or every Tile, as one undo step. Each suggestion's Apply button and the dashboard's "Apply suggested fixes" button both call it.
- **`tile.dismissSuggestion`** (view) records the dismissal in the Tile's view (`dismissed`), so undo brings the suggestion back.

**In Auto**, DataPier applies the `view` fixes after each build, as the caller `rule`, and says in the chat what it changed. One Undo reverts them all. `rule` may call what the model may call, and nothing a person alone may do. A store hook, `onBuilt`, runs this after the Tiles are measured.

Splitting a multi-value column will be a Brief field, "How to count *column* when a row lists several values: as one combined value, or each value separately". It will change the per-category charts, which will unnest the column in their tile view. The row count and the KPIs stay per row, and the field says so.

### Validation before anything changes

The model's output is never trusted directly:

1. **Schema:** each call must match its Tool's arguments. Enums already restrict columns, Tiles and chart types to real ones.
2. **Meaning:** the Tool checks that targets exist and that any SQL passes the SQL guard.
3. **Policy:** `run` refuses a `model: false` Tool from the model, even if its name is guessed.

A failed call is returned to the model as the result of that step, so it can fix it within the step limit. If the run ends with errors, you see them, and nothing from the run is applied.

### Where the code changes

| Today | After |
| --- | --- |
| Store actions called from the UI (`setField`, `pinSql`, `setPersona`…) | Tools in `src/tools/`, called with `run(toolId, args, 'user')` (built) |
| `store.ask`, `Answer` | `prompt(text, target?)` in `app/prompt.ts` starts a run (built). Answers are cards in the chat, shown by the `answer.show` Tool, and become Tiles when pinned |
| `brief: BriefHistory`, `pins` | one history of `{ brief, layout }`; pins are Tiles (built) |
| `buildSpec(pack, brief, width)` | `buildSpec(pack, brief, tiles, width)` with a `TileView` per chart (built) |
| `planAnswer` in `llm/skills.ts` | `llm/run.ts`: the loop, the step schema and the token budget; `core/toolIndex.ts`: BM25 retrieval; `app/prompt.ts`: rules, then the run, then Question mode and Proposals (built). The answer card's own Q&A stays for the suggested-question chips. |
| Question mode only shapes the questions before build | Question mode also decides what a run applies |
| Chat input "Ask about the data…" | one prompt box and a prompt box in each Tile's menu (built), and Proposal cards |

Build order, each step usable on its own: the Tool registry and `run()`, with the UI moved onto it (no model); the Layout and one undo history; Tile facts and suggestions; rules; the Tool index with its retrieval test set; the run loop with `data`, `tile` and `layout`; then `brief`, `questions` and `sql`, with Proposals.

## Fixed rules vs model work

| Tools (no model) | Skills (use a model) |
| --- | --- |
| Profile columns | Draft the Brief: map columns to roles |
| Rank questions by how much each answer changes the number | Run a prompt: open Tool groups and call Tools, including writing SQL for questions |
| Run Checks | |
| Guard SQL | |
| Build the Mosaic spec from the Brief and Layout | |
| Every action the UI or the model takes (the Tool registry) | |
| Match common prompts to Tool calls, and validate every call | |
| Decide from Question mode what a run applies or proposes | |
| Compute Tile facts and suggest fixes from them | |

If no model is connected, drafting falls back to the Domain pack's column-name rules and marks every field as assumed. Everything except free-form prompts still works, including prompts that match a rule and every Tile suggestion.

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

Reasoning models served by LM Studio may return structured output in `reasoning_content` and leave `content` empty. The client reads either, so the reply isn't mistaken for invalid JSON.
