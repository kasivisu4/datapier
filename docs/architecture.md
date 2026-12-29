# Architecture

How v1 is built. The scope is in [v1-scope.md](./v1-scope.md) and the terms are in [CONTEXT.md](../CONTEXT.md).

## Shape

DataPier v1 is a web app. You start it with `pnpm dev`, or open the hosted copy. All the data work happens in that browser tab. The only other connections are to the model you choose and to the service that keeps accounts, workspaces and share links.

```
browser tab
├─ UI (React)                 rail and top line, Brief (dashboard and answers), Build (Panels), Explore (canvas), Settings
├─ core/ (pure TypeScript)    Brief, questions, SQL guard, the Domain pack contract: no DOM, no I/O
├─ domain/                    Domain packs: lending, plus a generic pack for any data
├─ engine/ (DuckDB-Wasm)      loads files, profiles, runs SQL in a Web Worker
├─ spec/                      catalog charts → Mosaic spec → linked charts (vgplot)
├─ llm/                       OpenAI-compatible client ──► LM Studio / Ollama / cloud
└─ app/cloud.ts               accounts, share links ──► Supabase
```

## The screen

The dashboard is the canvas and gets the full width. Everything else stays out of its way until needed:

- **Modes** (the code calls them workspaces)**:** a rail on the left, 240px and folding to icons, goes to **Brief** (read the dashboard, ask about it), **Build** (the Review, Datasets, Schema, SQL and Spec tabs) and **Explore** (the dashboard, to change). `core/workspaces.ts` holds what is on screen and every move between them; `ui/Shell.tsx` draws the rail and each mode's first line. There is no band across the top: the **top line** sits on the mode's own background, with no border, and has the data's name, the source badge, and Undo and Share, or in Brief **Present** and **Show answers**. On a phone it also has the button that opens the rail.
- **Settings:** at the foot of the rail, over Theme, a line that unfolds into its sections. Each opens at its place on one page, `ui/SettingsPage.tsx`, instead of the mode; Esc goes back. A new section is an entry in `SETTINGS` (`core/workspaces.ts`) and its rows on the page: the rail, the page, the docs and `layout.openSettings` all read that list.
- **Build's panels:** Checks shows the findings, then the Checks and the definitions, those needing a look first. Profile lists the columns, with what the Brief uses each one as.
- **Brief (the mode):** `ui/Brief.tsx` is the dashboard at full width with a prompt box under it. The first question opens the answers beside it, or below it, and there are only those two states: folded and split. The line between them can be dragged (`core/split.ts`, `ui/split.tsx`); where it stands belongs to this browser, not the Doc. Both sides are in the flow, so an answer never covers a chart, and under 860px the answers are always below. They are Brief's own conversation, which starts empty: `ChatItem.talk` says which of the two an item belongs to, `inTalk` picks them, and what an AI agent did shows in both. Each question has one answer: a folded "Worked on" line (steps, SQL, what the model was sent), the words, one chart in a card (Pin), and a footer that says it is a draft and what it assumes. The words appear while the model writes them, but only once its reply is known to call no Tool: a message beside a query is written before the result is known, so its numbers would be guesses (`messageSoFar`). Follow-up questions come from the model in the same reply. The dashboard here is a page to read (`Dashboard` with `reading`, and `ui/Reading.tsx`): the same charts from the same code, in larger type, without what moves or edits them, and with a foot that always says Draft. **Present** (`layout.focus`) leaves only that page; ← and → light up one chart at a time.
- **Filter controls:** Explore's filter rail and Brief's line of filters (`ui/Filters.tsx`) are two drawings of the same Filters. On screen, Explore's rail is **Suggested filters**: the filters in use, the presets, then **Filter by column**. `core/suggestedFilters.ts` ranks the columns: what each one is, whether the charts, their filters and the headline numbers read it, and whether recent questions name it. A connected model's pick (`filterControls` in `llm/skills.ts`) adds points and never replaces the ranking. A person's choice (`layout.filterRail`) does replace it. A column with a filter is always in the list, and the list holds still while the pointer or the keyboard is in it. The control (toggle, chips, picker, range, dates or search) follows the column's type (`core/filterControls.ts`), unless someone chose another. A control that can't work on a column is never offered.
- **Filter presets:** `core/filterPresets.ts` makes slices such as one group of places in one year: two Filters or more on different columns. The engine holds no place, status or other word of a field; it reads them from the spec.
  - **The spec.** A Domain pack has `groupings` (`Grouping` in `core/pack.ts`): a role or column, and named groups of its values as lists or patterns, `watch` for rows to look into, and `covers`, the share of the values it must know to be used at all. The Brief has `groupings` too, the ones a person saved (`brief.groupings`, person only, one step to undo); they go along in share links. `core/groupings.ts` works out which groups the open data has. Definitions come as Filters (`slices`): a confirmed one ranks above every group and takes over the values it settles, an assumed one ranks below, an open one isn't used. The lending pack's regions and statuses are in `domain/lending.ts`.
  - **A connected model** fills the gaps. `proposePresets` in `llm/skills.ts` has the schema, sample values, the spec and the recent questions in its prompt (there is no embedding index). It returns Filter parts, never SQL, and groupings for columns the spec doesn't group. `checkProposals` and `checkGroupings` drop what the data doesn't have. A model that may not see values gets the groups' names only, and proposes no groupings.
  - **The fallback** is for data with no groups or definitions in its spec and no model's proposals: the most common values, the top quarter of a number and the latest period, two at a time. It is the same for data in any language or field. A pack's `notAmounts` names the number columns, such as coordinates, that aren't amounts.
  - The rows of each are counted in one query and nearly empty ones left out.
- **When presets are made:** `ui/usePresets.ts` makes them once per key (`core/presetCache.ts`): the data's fingerprint, the spec (the pack's groupings and what the Brief says), and the recent questions. Filters, selections and chart changes aren't in it; charts count as they were when the presets were made. The model's answer is kept under the same key and is asked for only while no question is being answered.
- **Reviewing presets:** `ui/PresetReview.tsx`, in the rail. Decisions are in the Layout (`presets`: what is kept and what was removed) and go through `layout.presets`, which only a person can call, one step to undo each. Once one is kept, only kept ones show. A preset isn't stored as being on: it is on when the dashboard's Filters match it, and a click runs `filter.set` and `filter.clear` in `inOneStep`. Brief's line has no presets: its controls fill it.
- **Headline numbers:** `ui/Kpis.tsx`. Cards in a row are always equally tall, with their names and numbers on one line and their controls at the bottom, however much each says. How much that is (`core/kpis.ts`: Compact, Detailed) is chosen by the model (Auto), for all of them, or one at a time (`layout.kpis`). A number is compared with all rows whenever a filter, a zoom or a selection narrows it. Months too new to judge, and one that isn't over, are dashed and left out of the highest and lowest. There are as many cards in a row as fit without cutting a number short.
- **Dashboard header and words:** the Layout holds a title, a takeaway for the dashboard and for each chart, and Blocks (headings, text and notes) on the same grid as the charts. A Block is exactly as tall as its words. Words a model wrote are `suggested` until a person accepts them (`block.accept`, person only). While a filter, a zoom or a selection narrows the rows, a `suggested` takeaway is shown as a line worked out from those rows by fixed rules (`core/takeaway.ts`, `ui/takeaways.ts`), once the change has settled; the saved words don't change, so they are back when the rows are. A chart without a takeaway shows such a line all the time, with or without a model; it is never saved, and isn't marked `suggested`. A person's words are always shown as written. The pack's note about newer periods (`matures.note`) shows under a chart or an answer only while its newest ones are lower (`core/maturing.ts`). Notes are left out of share links.
- **Picking a source:** `ui/Start.tsx` is Explore before any data is open, in the same frame as the dashboard: File, Link and Your own ClickHouse under **Your data**. `App` shows it while `phase` is `empty` or `choosing` is set, and Brief and Build wait for data. Sources shared by a workspace come in phase 2, in a group under it.
- **Saved work:** `app/autosave.ts` keeps the open work in IndexedDB: the data (when it is at most 15 million cells and 200 MB), the Doc with its undo history, the conversation and the SQL text. A reload brings it back. Without the data, or for a Live dataset, the start page asks for the source again and then puts the rest back. It never saves passwords or the links files came from.
- **Build's review:** `ui/Review.tsx` is Build's first tab: the dataset and what it feeds, the rows in the file beside the rows the charts use (`pack.viewFilters` names the definition that leaves the others out; with none, the line is a warning), the definitions with Confirm, and flags. Flags are the Checks that failed and the SQL tiles no definition covers; each opens its query in SQL. Versions, publishing, and flags people raise and resolve come in phases 2 and 3. Build has no prompt box; a run or a Proposal that waits for an answer still shows there. `PrivacyPanel` is on the settings page.
- **How far to trust it:** `TrustStatus` in `ui/Blocks.tsx`, on the mode's top line (the Dashboard draws it there through a portal), always says Draft, and says beside it when a check failed. Clicking Draft shows the assumed definitions, the questions, the checks, the rows used and how recent the data is. At full screen it is on the page. What is selected on a chart is said under the numbers, with Clear selection.
- **While it loads:** with a model connected, the model decides the Brief, both which column fills each role and each of the Domain pack's definitions, in one request, and the dashboard waits for it ("qwen3-14b is reading your columns…"). The column-name rules draft the Brief only when no model is connected, or when the model fails, and a note says which. Either way the charts are drawn once, from one Brief, and never change under your hands. Each chart is sketched until its own data arrives, so they appear one by one. The questions that change the numbers most are optional, behind "Answer 3 questions".
- **Prompt bar:** at the bottom of the canvas. Question mode, in Settings, sets how much the model may change without asking. Replies to the latest prompt (a short message with Details, a Proposal, a choice, or an answer card) pop up just above it and can be closed. Every reply that used the model has a **Prompt** link showing exactly what was sent for it (each call, with its system and user messages) and what came back, so nothing the model sees is hidden. It reads the same records as the Logs, so it is empty while the Logs are paused. The whole conversation opens from History as a panel docked beside the canvas, so the canvas and its bar make room instead of being covered. `/` jumps to the bar.
- **Aiming at a chart:** clicking a chart's title aims the prompt bar at it. A chip in the bar shows which chart, and Esc lets go. So does selecting a part of it.
- **Selecting a part of a chart:** a bar, a point, a line, an axis, the legend or a compared-with line (`core/chartParts.ts`, `ui/parts.ts`). A click on a bar, point or bin still cross-filters the other charts, and also selects it: its card is outlined, its name shows among the card's actions, and with the inspector open, the inspector goes to the options for that part. Every part can be reached with Tab and the arrow keys. What is selected is not in the Doc.
- **Charts:** a chart's readability fixes fold into one badge ("2 fixes") among its actions, with Apply, Apply all and dismiss. Ask, the pencil and a ⋯ menu show on a card's top edge under the pointer or the keyboard, and always on touch. ⓘ beside the title has the definitions behind the chart. Where its numbers come from (the file, the rows it uses, the definitions and the query, `ChartSource`) is not on the card: it is a section of the inspector, and a chart selected with the inspector closed (its title, a part, Ask; not a bar clicked to filter) shows it alone in a card that floats on the right, so no chart moves, and clear of the selected chart where there is room (`sourceShownFor`, `ChartSourcePanel`, `sourcePlace`). The pencil opens the chart's options in an inspector docked on the right, with the chart itself live beside it (on a phone, a sheet over the lower half). It has four tabs: Data, Mark, Style and Filter. Changing a chart in words is the prompt bar's job, aimed at the selected chart. **Edit as spec…** in the chart's ⋯ menu edits its own spec as text (`spec/chartYaml.ts`) through the same `chart.update` as everything else, and shows the Mosaic spec made from it. Changes apply to the dashboard at once. The inspector's own Undo takes back one; once it closes, everything done in it is one step for the dashboard's Undo. Trying another kind of chart and coming back gives the chart it was, notes included. **Add** → Chart adds one and opens its options. A histogram says under it how to read it. A chart is drawn at its card's real width, measured live, and the dashboard uses two columns only when two charts fit side by side. A full-width chart takes its own row and is drawn taller. Category labels get as much room as the longest one needs (from Tile facts), up to 200px.
- **Color:** the interface is ink on paper: near-black for actions, cool grays for chips and selection. Color is kept for data and status. Charts take theirs from one of four palettes (`PALETTES` in `app/theme.ts`, set by `theme.palette` or in Settings), unless one chart is given one of the 8 in `HUES` (`core/chartSpec.ts`). A palette is a block of `--chart-*` in `index.css`, picked by `data-palette` on the root and kept in localStorage beside the theme. It belongs to the person looking, not the dashboard, so it isn't in share links or Undo. Colors 5 to 8 of each were found by a search for the largest distance from the others, for normal and red-green color-blind sight. Some agreed colors have less than 3:1 contrast (listed in `ui/theme.test.ts`), so groups always come with a legend and tooltips.
- **Marks:** bars are square, so they end exactly at their value, and at most 40 px thick. Grid lines are thin and plain; only a line you compare with is dashed.
- **Theme:** System, Light or Dark (`app/theme.ts`). Every color is named once in `index.css` with both its values (`light-dark()`), and screens use only those names, which `theme.test.ts` checks. A chart's spec keeps plain colors (Minimal's light ones), so that it works outside DataPier; CSS shows each in the palette and theme in use, so switching redraws nothing. The docs share the setting through VitePress's own storage key.

## Chart style

Every chart is drawn by `spec/buildSpec.ts`, and all of its axes are decided in one place, `spec/axes.ts`. A chart says what each axis measures: a `count`, a `quantity`, `time`, or a `category`, and whether it is log. `axis()` turns that into Observable Plot options. We considered patching each chart type instead, but then every chart makes its own axis choices and they drift. That drift is how a log histogram ended up with crowded ticks.

- **Linear and time axes keep Plot's choice.** Plot, like D3, asks the scale for about one tick per 35px (y) or 80px (x), and its time format adapts ("1960 … 2020", or months within a year). We set no format of our own.
- **Log axes** (symlog, so zeros still draw) get ticks at powers of ten, from 0 to the first power at or above the axis maximum, thinned so labels stay at least 28px apart. Plot's own symlog ticks are evenly spaced numbers, which bunch at the top. Plot doesn't remove ticks outside the axis, so the range is set explicitly from the maximum in Tile facts. For a histogram that maximum is the row count, since no bar can hold more. When values go below zero (differences from the average), the axis reaches down the same way, so bars never run off the chart.
  The axis counts from 1 unless every value shown is far above it: bars of 10²⁴ and 10²⁶ on an axis from 1 look the same length, so it starts at the power of ten below the smallest value shown.
- **A log histogram** whose values span a thousand times or more gets log-spaced bars and a log value axis, with Rows left linear. Otherwise nearly every row sits in the first bar. With a smaller span, or zeros, Log changes the Rows axis instead. Rows with no value are never counted.
- **Number labels** stay plain (1,000; 150,000) until an axis passes a million, then become compact (2.5M), and from 10¹⁵ powers of ten (1.5×10²⁶), as SI prefixes are ones nobody knows there ("500Y"). `core/number.ts` is the one place numbers are written: KPIs, axes, Summary sentences and, as SQL, the average label and note values. A Mosaic spec can only name a d3 format, so `spec/dress.ts` swaps in the app's labels just before drawing, also shortening long category names to their margin and calling a missing one "(blank)".
- **A period with no value** is left out of a line, so the line runs on instead of breaking into specks.
- **Category axes** show names only, with no tick marks or grid.
- **Marks** use the palette's main color, and a line on its own its line color. Bars have a 2px gap between neighbours and a rounded value end: `ui/smooth.ts` marks which end that is and CSS clips it, so the spec's bars stay plain. After a click, `markPicked` in `ui/zoom.ts` marks the bars picked and not, and CSS dims the rest. Lines are 2px without a dot on every point. Every mark has a hover tooltip (`tip: true`). Gridlines are horizontal, except on sideways bars, which get upright ones along their values. Tick labels use tabular numbers, and axis titles are one step darker than tick labels (`index.css`).

## Choices

| Area | Choice | Why |
| --- | --- | --- |
| Language | TypeScript | One language for the app and for extensions. |
| UI | React 19, Vite, Tailwind CSS 4, Zustand | Common and well supported, with fast reloads. |
| Data | DuckDB-Wasm in a Web Worker | Files stay in the browser unless you share them. The engine is loaded from the app itself, not a CDN, so it also works offline. |
| Charts | Mosaic vgplot, from a generated Mosaic spec | Cross-filtering runs as SQL in DuckDB, so it stays fast on large data. The spec can be validated before anything is drawn. |
| SQL editor | CodeMirror 6 | Syntax highlighting and table and column suggestions. |
| Spec panel | YAML (`yaml`) in CodeMirror, with the chart beside it | Like the Vega Editor, for Mosaic specs. See "The Spec panel". |
| Models | Any OpenAI-compatible server | LM Studio and Ollama run locally. A cloud endpoint works too, under the privacy rule below. |
| Accounts and share links | Supabase: sign-in, one table, one private file bucket | Free at this size, and its database rules decide who may read what, so there is no server of our own. See "Share links". |
| Tests | Vitest | Covers the pure core, the SQL guard, the packs, and that no domain words leak outside `src/domain/`. |

## Domain packs

The core, engine, prompts and UI know no domain. Everything field-specific sits behind one interface, `DomainPack` in `src/core/pack.ts`:

- the column roles to map and the Definitions to ask about
- how the Brief compiles to SQL, and the name of the resulting view
- the number each question is compared on, the Checks, KPIs, catalog charts and summary sentences
- suggested questions, SQL examples, notes for the model, and sample data

After profiling, every installed pack scores how well it fits the data, and the best one is used. A pack must match at least half its roles; otherwise the **generic** pack is used, which only picks a date, a measure and a category. Whole numbers in a column named like a year (1952, 1957…) count as dates there, and a measure named like a rate is averaged, not totalled. You can switch packs from the top bar. A test fails if a domain word appears anywhere outside `src/domain/`.

To add a pack, write a file in `src/domain/` that exports a `DomainPack` and list it in `src/domain/index.ts`.

## The Brief drives the numbers

The file is loaded as a table that is never changed: `raw`. The pack compiles the Brief into one view, named by the pack (the lending pack calls it `loans`, the generic pack `data`). The view adds the columns the Definitions decide and removes rows the Brief excludes. Every chart, Check and question reads that view. Changing a Brief field rebuilds it and refreshes the dashboard, so a chart can never use a definition the Brief does not show.

SQL tiles are different. They keep the SQL you wrote and are marked as outside the Brief.

## Several sources

The reasons and rules are in [ADR 0005](./adr/0005-several-sources-and-a-datasets-registry.md).

```
src_<id>  one table per source ─► slv_<id>_<n>  its cleaning steps, as views ─► gold_next ─► raw
```

- **`core/pipeline.ts`** holds the `Pipeline` format and compiles it to statements with `@uwdata/mosaic-sql`. **`core/combine.ts`** turns what a person chose in the form into one.
- **`engine/pipeline.ts`** runs the statements, counts each step, and stops at the first that would give wrong numbers. `gold_next` takes the place of `raw` only when it is complete.
- **`app/sources.ts`** holds what is open. With one source nothing more is kept: `state.sources` is empty and `raw` is that file. A second one copies the first into its own table.
- **Charts never read a source.** The SQL explorer can, but a query that does can't be pinned.
- **`app/autosave.ts`** keeps each source under a key of its own, all of them or none.
- **The registry** (`core/registry.ts`) is metadata in Postgres. Gold gets there by itself: a trigger lists the file of every draft and version, and Promote adds what it was made of.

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

This is v1, which is built. "Tools v2" below replaces its one-verb-per-change Tools with a few typed languages.

Today the store has one function per action (`setField`, `pinSql`, `ask`…) and the UI calls them directly. After this change, each action is a Tool in a registry, and both the UI and the model call it through one function:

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
| `questions` | skip a question, or all of them | view: skipped fields stay marked assumed |
| `tile` | chart type, encoding, aggregate, top N with "Other", sort, scale, axis range, labels, title, size, filters | view |
| `layout` | add, remove, reorder, show or hide Tiles; pin a temporary Tile; open a Panel or a mode; Focus mode; the dashboard's title and takeaway | view |
| `block` | add or change a heading, text or note between the charts | view |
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
- **`commit(edits)`** in the store is the only function that writes either record. So there is one undo stack and one log. The store keeps one history of `{ brief, layout }` snapshots; several Edits in one call are one undo step, and impact numbers never create one. The Undo button sits on the top line, because it covers the dashboard as well as the Brief.
- The mode, the Panel and Focus mode are navigation, not history: they are Tools, but undo doesn't step back through tab clicks.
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

`TILE_OPTIONS` in `spec/buildSpec.ts` says which settings each catalog chart can draw. The inspector and the `tile.*` Tools both read it, so neither offers a setting the chart ignores. What X, Y and color may be comes from `core/chartEdit.ts`, which also makes the Chart spec patch for each pick. It offers only what draws, and `spec/chartEdit.data.test.mjs` runs all of it in DuckDB. Charts over dates and histograms can be zoomed in on (`core/drill.ts`, the `chart.zoom` Tool): a double-click, or a click or drag and the button under the chart, adds a step to the Chart spec's `drill`. Each step holds the part (from `min` up to but not including `max`) and the finer grouping shown there; the chart's own channels don't change, so going back out restores them. The whole dashboard is narrowed to that part: `narrowing()` in the store adds every visible chart's zoom to the dashboard's filters, and the views, the numbers on top and answers all read from there. The zoom itself is only ever stored on its chart, so Undo and share links need nothing extra. A hidden chart's zoom narrows nothing but itself. Dates on bars are named by `core/period.ts`, in UTC. While a selection on one chart filters the others, `ui/smooth.ts` holds their axes and order and moves each mark from its old place to its new one; the value axis rescales only when the values outgrow it or fill under 35% of it. A chart that is built again takes over from the old picture, and the old one leaves the coordinator. Quarters are always named Q1 to Q4. A text column in which every value is a quarter ("2026-Q1", "2027Q2", "Q3 2025") is stored as dates when a file loads (`core/quarter.ts`); its profile keeps `grain: 'quarter'`, so nothing offers months or days it doesn't have.

`Pin` is gone: a pinned SQL result or answer is a Tile. A question's result still lives in the chat until the run loop (step 5) makes it a temporary Tile; its Tile id is `answer_<id>`, so the chat knows whether it is pinned.

**Not built yet**, because each needs SQL rather than a drawing option: top N with an "Other" bucket, axis ranges, tile filters, splitting a multi-value column, and changing a pack chart's catalog type. They will compile to a small per-tile view, `tile_<id>`, which reads only the Brief's view, so a Tile can regroup or filter rows but never reach past the Brief to `raw`.

### Drawing a Tile

`buildSpec(pack, brief, tiles, width)` turns each visible Tile into a Mosaic spec, in Tile order. Drawing settings map straight to Mosaic options: `symlog` scales, `sort: { x: '-y', limit: N }` for top N, `xTickRotate` or `xAxis: null` for labels. Where each Tile sits and how big it is comes from `arrange` (below).

### Arranging the dashboard

The dashboard is a grid of 12 columns, with rows of 24px and gaps of 16px. Each Tile has its own box: `x`, `y`, width and height. That list of boxes is a **Grid** (`spec/arrange.ts`), and it is the only idea behind moving and resizing: pulling an edge, dragging a card and asking the model all make a new Grid.

| What you do | Function | Tool |
| --- | --- | --- |
| Drag a card beside, above or below another, or onto its middle to trade places | `put` | `layout.grid` (the model has `layout.arrange` and `tile.place`) |
| Drag a card into an empty space | `fillHole` | `layout.grid` |
| Pull a right edge | `pullSide` | `layout.grid` |
| Pull a bottom edge | `pullBottom` | `layout.grid` |
| "full width", "make it taller" | `setColumns`, `pullBottom` | `tile.size` |

Two rules keep it predictable:

- **A height belongs to one Tile.** Growing a Tile never stretches another. What is under it moves down; what is beside it stays.
- **Tiles rise until they touch something** (`settle`). An empty space that is left is drawn as a place for a chart: drop one there, or choose "+ Add a chart here".

The box is stored in the Tile's `look.at`; a height of 0 is automatic. Until something is moved, Tiles flow two per row, read from the older `width` and `height`, so links shared before the grid still open.

We had rows with stacked columns before. A height then belonged to the whole row, so growing one chart stretched its neighbours, and one tall chart beside two was hard to make.

`arrange(slots, width)` turns the Grid into cells for one window:

- **Level plots.** Cards side by side with the same top get the same room around their plots, set by the neediest one: the tallest header, and the most under a plot. So the plots start level, share a baseline when the cards are as tall, and pulling one card's edge doesn't redraw the chart beside it.
- **Measured cards.** A card's header, color legend and words are measured (`useChrome` in `Dashboard.tsx`), and a card is never shorter than they need with a readable plot: 13px for each name down the side.
- **Extras go under the chart:** filter chips, "The 10 largest of 20", legends and notices. Above it, they would push one plot down.
- **Narrow windows don't change what is stored.** Cards too narrow to read wrap in that window only. Below 600px there is one column.

### Moving and resizing by hand

`ui/drag.tsx` holds the gestures. Each move makes a Grid and the dashboard draws it (`preview` in `Dashboard.tsx`), so what is on screen while dragging is the result. We had marked drop zones first; people had to work out what each zone would do.

- **Letting go is one Tool call**, so one Undo. Esc puts everything back.
- **Dragging.** A small copy of the card follows the pointer with a few words on what letting go does, and the others make room. A chart's left or right side means beside it, its middle means trade places, and the rest above or below it in its column. After the charts move, the pointer has to travel 14px before they move again, or they would flicker at a border.
- **In one column** a drag changes only the order (`tile.move`), so widths chosen in a wide window are kept.
- **Keyboard.** Every edge takes focus and arrow keys. Double-click a right edge for the full width, a bottom edge for automatic height.
- **Charts resize in place.** `MosaicChart` changes the size of the drawn plot and renders it again. Nothing is queried, nothing flashes, and a selection made on the chart stays. Any other change builds the chart again.

### Selecting on a chart

A selection filters the other charts. Two Mosaic features broke this and are off:

- **`highlight`** (fade the bars outside the selection) asked the other bar charts for a column they don't have. Those charts then stopped updating and showed unfiltered numbers.
- **Line thinning** (`optimize`) counts rows, not points. With a selection on another chart it undid the grouping by month, and the line jumped between 0 and 100%. The setting belongs on the mark's `data`; on the mark itself Mosaic ignores it.

### The Spec panel

`ui/SpecPanel.tsx`: pick a chart or the whole dashboard, edit its Mosaic spec on the left, and see it redrawn on the right. It is YAML because that reads more easily than JSON; `specYaml` names each chart in a comment. JSON can be pasted in (it is valid YAML) and exported.

- **A place to try things.** Edits stay in the panel, marked "Edited", and Reset drops them. They never reach the Brief, the Layout or the dashboard, so a number on the dashboard always comes from the Brief.
- **Same inputs as the dashboard.** Both call `useChartInputs`, so an unedited spec draws the chart you have.
- **Apart from the dashboard.** Each drawing gets its own Mosaic coordinator and selections.
- **Read-only.** That coordinator's connection (`guardedConnector`) parses every query and lets through only those that read the loaded data. It checks queries, not the spec, so no part of a spec can get around it. `data:` and `config:` at the top are refused with a clear message.
- **Mistakes.** The last good chart stays, faded, with the reason under it and the line marked when it is known.

### A prompt is a run

A prompt starts a **run**: a short loop in which the model calls Tools until it is done. The run works on a draft copy of the Brief and Layout, so its `read` Tools see its own changes, and nothing reaches the dashboard until the run ends.

### Many Tools, small prompts

Status: built for the `data`, `answer`, `brief`, `tile`, `layout` and `sql` groups (`RUN_GROUPS`). The `questions` group stays out: answering is the person's part. `brief.switchPack` is person-only, because it redrafts the Brief and resets the Layout, which no Proposal can hold back.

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
| Results so far | 1,200 tokens | Each observation capped; the rows of an answer or query stay, since the reply is written from them; other older steps shrink to one line ("set tile 3 scale → log: ok") |
| Prompt and reply | the rest | At most 6 steps per run |

If a step would go over, the oldest results shrink first, then the least recently used schemas unload. The Logs show each step's token count by part, so a growing prompt is visible.

**What the model sees from `read` Tools** follows the privacy rule. A local model gets small results (at most 20 rows, aggregated where possible). A cloud model gets only the shape of a result (row count, column names and types, or the error) unless you turned on "Share data values with this model". The Privacy panel lists what each run sent.

**Guards for small models.** The instructions say to call only a Tool that does what was asked, and to say plainly when none does. They also list what isn't built yet (axis ranges, filters, splitting values, changing a built-in chart's type), so the model can say so instead of reaching for a Tool that only sounds similar. A repeat of a call that already succeeded is skipped, and a step that only repeats ends the run. A reply sent in the same step as a query is written before the result exists, so after `answer.show` or `data.query` the model always gets one step (once per run) to read the result and state it. Without this, the model answered 12.5 when the query returned 2,304.53.

**The data's profile.** When a run loads chart, answer, SQL or Brief Tools, the state lists the view's columns with values: top values for categories, range and average for numbers, date range, and the share missing when 5% or more (`llm/profileText.ts`). Values follow the privacy rule: a cloud model without "share values" gets kind and distinct count only. Columns the prompt names (or whose values it mentions) and those the aimed chart uses keep their detail when the rest shrinks to fit about 700 tokens.

**Questions and measures.** A measure is a formula, not a column. So when a run can write SQL, the state gives each measure's SQL and the pack's formula note, and a "column not found" error for a measure's name comes back with the formula (`measureHint`). Before this, the model wrote `SELECT addr_state, default_rate`. A prompt that only asks ("Which…", "How many…") may change nothing: view and meaning calls are refused (`asksOnly`). Before this, answering which states had the highest default rate also highlighted the top 5 of "Amount lent by state", a different ranking.

**Earlier turns.** Each run carries the last few prompts and what came of them: the model's reply and the Tools it used, oldest dropped first, within 350 tokens (`earlierTurns` in app/prompt.ts, `earlierText` in llm/turns.ts). So "that chart" or "make it bigger" resolve against what came before. Only turns of the same conversation go along, Brief's or Explore's. An answer is given as the spec or SQL it was worked out from, so "break that down" keeps its measure; the last turn always stays, without its middle if it is too long. Replies carry no rows, and for a model that may not see values no filter, title or SQL either, so nothing reaches the model it didn't already see.

**Filters in Brief.** A prompt in Brief never narrows the whole dashboard by itself. The rows a question names go in its own answer's spec, and the answer says "Only in this answer". When the prompt is about the dashboard itself, the filter becomes a choice for the person (`readingOnly` in app/prompt.ts). Before this, every prompt went to the model alone.

**Undone turns say so.** The store remembers which chat message made each Doc (`creditChange`). When Undo reverts exactly that Doc, the message is marked undone: the chat greys it with an "Undone" mark, and the model's earlier turns add "(The person undid this: it is no longer on the dashboard.)". Before this, the model copied an undone colour-by-grade reply when asked again to show only grades A and B.

**What you see of a run.** Each reply lists the tools it used as small chips, always visible. Details lists each call in plain words, with its SQL. SQL is laid out by clause (`core/sqlFormat.ts`, whitespace only) and has Copy and Open in SQL. Answer cards show their SQL in the conversation, and behind Show SQL in the reply above the prompt bar.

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
- **Agents.** A call from an MCP agent is settled by the same code as a run (`agentCall` in `app/prompt.ts`). An agent goes on working while its Proposal waits, so what it asks for collects in one Proposal, which applies to the dashboard as it is when you approve. Runs and agent calls take turns, so neither records the other's Edits.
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
| Store actions called from the UI (`setField`, `pinSql`…) | Tools in `src/tools/`, called with `run(toolId, args, 'user')` (built) |
| `store.ask`, `Answer` | `prompt(text, target?)` in `app/prompt.ts` starts a run (built). Answers are cards in the chat, shown by the `answer.show` Tool, and become Tiles when pinned |
| `brief: BriefHistory`, `pins` | one history of `{ brief, layout }`; pins are Tiles (built) |
| `buildSpec(pack, brief, width)` | `buildSpec(pack, brief, tiles, width)` with a `TileView` per chart (built) |
| `planAnswer` in `llm/skills.ts` | `llm/run.ts`: the loop, the step schema and the token budget; `core/toolIndex.ts`: BM25 retrieval; `app/prompt.ts`: rules, then the run, then Question mode and Proposals (built). The answer card's own Q&A stays for the suggested-question chips. |
| Question mode only shapes the questions asked | Question mode also decides what a run applies |
| Chat input "Ask about the data…" | one prompt box and a prompt box in each Tile's menu (built), and Proposal cards |

Build order, each step usable on its own: the Tool registry and `run()`, with the UI moved onto it (no model); the Layout and one undo history; Tile facts and suggestions; rules; the Tool index with its retrieval test set; the run loop with `data`, `tile` and `layout`; then `brief`, `questions` and `sql`, with Proposals.

## Tools v2: a few languages, not many verbs

Status: steps 1 and 2 are built: Chart specs, semantic types, measures and the compiler, with every chart drawn from a spec; and `chart.update` / `chart.create`, which the model uses to change or add any chart. Steps 3–5 are designed. This replaces the one-verb-per-change Tools above.

### Why v1 doesn't scale

V1 gives the model one Tool per change: `tile.scale`, `tile.topN`, `tile.sort`, `tile.labels`, `tile.title`, `tile.size`, `tile.hide`… That works for presentation, but analysis requests don't come as a fixed list. "Interest rate by state", "average instead of total", "by quarter", "only 2020 onwards", "split by grade", "count each notability value separately" are each a new verb. We'd keep adding Tools, and the model would keep picking a near miss. With no Tool that could change what a chart plots, it renamed the chart instead.

| What analysts ask for | v1 |
| --- | --- |
| Ask a question | `answer.show` |
| Change what a chart plots: fields, aggregate, time grain, chart type | none |
| A new chart | only by pinning an answer |
| Filter, bucket, split multi-value fields, derive a column | none |
| Change a definition | `brief.set` |
| Change how a chart looks | 9 narrow `tile.*` Tools |
| Arrange the dashboard | 4 `layout.*` Tools |
| Look at the data | 4 `data.*` Tools |

### What current practice says

- **Fewer, richer tools.** Anthropic's guidance for agent tools: don't wrap every operation as its own tool. Consolidate the operations people combine into one tool, namespace tools by what they act on, return high-signal fields rather than ids, offer concise and detailed responses, and write each description as you would brief a new colleague. Then evaluate on realistic multi-step tasks and read the transcripts. ([Anthropic](https://www.anthropic.com/engineering/writing-tools-for-agents))
- **A chart language the model writes, not a renderer's syntax.** Microsoft's Flint, which now powers Data Formulator, has the model write a short spec: semantic types for the fields, plus a chart type mapping fields to channels (x, y, color, size, facet). A compiler infers scales, axes, aggregation, formatting and layout. Its reasoning: models infer semantic types more reliably than low-level chart parameters. Microsoft reports higher LLM-judge scores than writing Vega-Lite directly, across three GPT models (its own evaluation). ([Microsoft Research](https://www.microsoft.com/en-us/research/blog/flint-a-visualization-language-for-the-ai-era/)) Other 2026 work also generates a declarative spec, checks it against a schema, and feeds errors back to the model. ([arXiv 2601.15385](https://arxiv.org/pdf/2601.15385))
- **Governed meaning beats free SQL where accuracy matters.** With a semantic layer, accuracy rises on the questions it models. Its failures are refusals rather than confident wrong numbers. Free SQL stays for questions nobody modeled. ([dbt](https://docs.getdbt.com/blog/semantic-layer-vs-text-to-sql-2026), [arXiv 2604.25149](https://arxiv.org/abs/2604.25149)) The Brief is DataPier's semantic layer.
- **Code as the action.** Agents that write code calling tools ("programmatic tool calling", "code mode") cut tokens and round trips for large models. ([Anthropic](https://www.anthropic.com/engineering/code-execution-with-mcp)) It's noted here for cloud models later. For 7–14B local models, one JSON-schema-constrained step at a time is still more reliable.

### Two shapes we considered

| | A. More verbs | B. A few languages (chosen) |
| --- | --- | --- |
| How "interest rate by state" is done | add `tile.plot`; next request, `tile.filter`, `tile.derive`, … | one `chart.update` with a Chart spec patch |
| Tools | grows with every scenario (28 today, dozens soon) | 12, stable; new abilities are new spec fields |
| What the model must choose | which of many similar verbs | which record to change, then fill a typed spec |
| Validation | one check per verb | one compiler checks every spec against field types and gives actionable errors |
| Drawing defaults (axes, top N, sideways bars) | scattered across verbs | in the compiler, once |
| Risk | near-miss Tool choices, as seen | a bigger schema per Tool. That schema goes into `response_format` (a grammar, not prompt text), and the prompt carries a short cheat sheet |

### The four languages

Every change is written in one of four small languages. Each belongs to the record it edits.

```
                       ┌──────────── what a prompt can write ────────────┐
 prompt ─► rules ─►    │ Brief edit     field = option, or a Definition  │──► Brief ──► view SQL ─┐
 retrieve (examples) ─►│ Chart spec     mark + channels + filters        │──► Layout (Tile.spec) ──┼─► compiler ─► Mosaic
 model step(s)         │ Data SQL       a derived view, guarded          │──► Layout (Tile.from) ──┘    (axes.ts, defaults,
                       │ Layout op      move · hide · show · pin · size  │──► Layout                     facts)
                       └──────────────────────────────────────────────────┘
 read-only:  data.describe · data.query · answer.show (an answer is a Chart spec over SQL, shown in the chat)
```

**1. Chart spec: what a chart shows.** A short spec the model writes, in the spirit of Flint and Vega-Lite. Pack charts become Chart specs too, so every chart on the dashboard can be changed the same way.

```ts
interface Channel {
  field: string                       // a column of the Brief's view or of a derived view
  aggregate?: 'count' | 'sum' | 'mean' | 'median' | 'min' | 'max' | 'distinct'
  bin?: true | number                 // numbers into ranges
  time?: 'year' | 'quarter' | 'month' | 'week' | 'day'
  sort?: 'value' | '-value' | 'label'
  top?: number                        // the largest N, the rest folded into "Other" when other is true
  other?: boolean
  split?: string                      // a separator: count "a,b" as a and b. Changes counts, so it is a meaning change
}
interface ChartSpec {
  mark: 'bar' | 'line' | 'area' | 'point' | 'histogram' | 'heatmap' | 'number' | 'table'
  x?: Channel; y?: Channel; color?: Channel; facet?: Channel; size?: Channel
  from?: string                       // 'brief' (default) or a derived view
  filter?: { field: string; op: '=' | '!=' | '>' | '>=' | '<' | '<=' | 'in' | 'between' | 'contains'; value: unknown }[]
  title?: string
  look?: TileView                     // scale, labels, size: how it is drawn, as today
}
```

"Change Loans by interest rate to interest rate by state" becomes:

```json
{ "tool": "chart.update", "args": { "tile": "int_rate_hist",
  "spec": { "mark": "bar", "x": { "field": "addr_state", "sort": "-value" },
            "y": { "field": "int_rate", "aggregate": "mean" }, "title": "Average interest rate by state" } } }
```

**Semantic types** come from the profile and Tile facts, not from the model: `time`, `number`, `category`, `id` (nearly every value unique), `multi` (a separator in most values), `flag`. The compiler uses them in three ways:
- **To check a spec.** For example: "A histogram needs a number on x; addr_state is a category. Use mark bar." An `id` is never aggregated. A `multi` field suggests `split`.
- **To choose defaults.** Time on x becomes a line. Many long category names become sideways bars. More than 25 categories show the top 25, said on the card. Axes come from `axes.ts`.
- **To size the prompt.** A field list with types is a few tokens per column.

**2. Data SQL: derived data.** For what channels can't express (window functions, joins, a ratio of two aggregates), the model writes a named derived view: one guarded SELECT over the Brief's view. A chart can use it as `from`. A derived view is outside the Brief and labelled so, like SQL tiles today. Turning one into a Definition is a Brief edit, and needs a person.

**3. Brief edit: meaning.** As today (`brief.set`), plus `brief.define` later: a named Definition as a guarded SQL expression. These are the governed numbers. Where a question maps onto them, answers rest on them rather than on free SQL.

**4. Layout op: arrangement.** One Tool with an op: move, hide, show, remove, pin, size.

### The Tool list

Twelve Tools, namespaced by the record they act on. Each has a description written for a new colleague, two or three example prompts with their arguments, and a concise result by default (`detail: 'full'` on request).

| Tool | Does | Effect |
| --- | --- | --- |
| `data.describe` | One look at a column, a chart's Tile facts, the Checks, or the whole dataset | read |
| `data.query` | A private check with SQL; never shown to the person | read |
| `answer.show` | Answer a question from a Question spec; SQL only for what a spec can't say | read |
| `chart.create` | Add a chart from a Chart spec, or from SQL for a ratio no column or measure holds (an `answer` tile, which follows the filters and can't go in a Data Product) | view |
| `chart.update` | Change a chart: a patch to its Chart spec, covering fields, aggregate, filters, look and title | view, or meaning with `split` |
| `chart.fix` | Apply its suggested readability fixes | view |
| `data.derive` | Create or replace a derived view (guarded SQL) | view, labelled outside the Brief |
| `layout.arrange` | Move, hide, show, remove, pin or size Tiles | view |
| `layout.open` | Open a panel | navigation |
| `brief.set` | Set a Brief field | meaning |
| `brief.define` | Add a Definition (later) | meaning |
| `sql.open` | Put SQL in the SQL explorer for the person | navigation |

The 9 `tile.*` presentation Tools fold into `chart.update`, which is one schema with many optional fields. Prompt rules keep working: "top 10" becomes `chart.update { spec: { x: { top: 10 } } }`.

### How the model finds and uses them

- **Retrieval over examples.** Each Tool's example prompts are indexed with its summary and keywords. People phrase requests the way examples do ("change X to Y by Z"), not the way summaries do, so a request finds `chart.update` through its examples. With 12 Tools the first call can carry all the signatures. Retrieval and `tools.search` stay for Extensions, which may add hundreds.
- **A cheat sheet, not the full schema, in the prompt.** When chart Tools are loaded, the prompt carries a Chart spec cheat sheet of about 150 tokens: marks, channel options, two examples. The full schema is in `response_format`, which servers turn into a grammar for decoding rather than prompt text.
- **Fields as a typed list.** Columns are listed once, with their semantic type ("addr_state: category · 51"), so the model chooses fields by meaning.
- **Actionable errors.** The compiler's checks return the fix ("use mark bar"), and the run gives the model the step it needs to retry.
- **A model that can't do something says so.** What isn't possible becomes a compiler error, not a missing Tool. So instead of reaching for a near miss, the model gets told why.

### How we'll know it works

The retrieval test set grows into a **task set**: a prompt, a starting dashboard, and the expected final state, such as the resulting Chart spec or a refusal. It runs against the index without a model in CI, and against a chosen local model on demand. That's how Anthropic recommends evaluating tools, and it's the only honest way to compare v1 and v2. Your "interest rate w.r.t state" request is the first case.

### Build order

1. **Built.** `ChartSpec`, semantic types and the compiler, with pack charts converted to Chart specs. No change for the person: the same dashboard is drawn from specs. What's in place:
   - **Chart spec:** `core/chartSpec.ts`. Marks are bar, line, histogram, number and table. Channels are x, y and color. A channel names a Brief `role`, a `field` or a `measure`, and has `aggregate`, `time`, `bin`, `sort`, `top` and `label`. `scales` says how values become places or colors: `value` (the axis with the numbers), `rows` (a histogram's counts) and `color`. They are named by what they measure, not x or y, so a chart keeps them when it turns sideways. `fitScales` drops what a change leaves without meaning, and `fromOldLook` reads the `look.scale` of 0.2.0. Bars always start at zero. `look` holds labels, one color, curve, grid, size and hidden.
   - **Patches:** a channel in a patch replaces the whole channel, `null` removes it, `look` merges key by key, and settings back at their default are dropped.
   - **Semantic types:** `core/semantic.ts` derives them from the profile (time, number, category, id, flag). Multi-value detection waits for step 5, because it needs the data.
   - **Measures:** each pack publishes them (`measures(brief)`). Generic has rows, total and average. Lending has default rate, loans, amount lent and average interest rate. Pack charts name roles and measures, so they follow the Brief.
   - **Compiler:** `spec/compile.ts` resolves a spec into one of the four shapes the drawing code knows (`core/chartShape.ts`). It checks against field types and gives errors with the fix: "A histogram needs a number on x; "Domain" is a category. Use mark "bar"". When the data no longer has something, the error names it, and the chart says so with Reset to default and Hide, keeping the change.
   - **Tiles:** a tile stores a `patch` over the pack's spec, plus dismissed suggestions (`view` is gone). The `tile.*` Tools write patches; `tile.reset` drops them. Tile facts are measured on each tile's compiled shape.
   - **Trust labels:** a changed channel adds the Brief fields it uses. Limiting or sorting doesn't count as a change.
   - **Golden tests:** `spec/golden.test.ts` holds 44 recorded Mosaic specs for both packs, under 11 settings at two widths, recorded from the drawing code before Chart specs. All 44 are identical after the change.
   - **Not drawn yet:** color groups and number or table marks on the dashboard. The compiler says so; step 2 draws them, since that's when the model can ask for them.
2. **Built.** `chart.update` and `chart.create`.
   - **`chart.update { tile, spec }`** takes a Chart spec patch. Before applying, it checks that each channel names exactly one of role, field or measure, then compiles the result. If it can't be drawn, nothing changes, and the model gets the compiler's fix ("use y: {"field":"int_rate","aggregate":"mean"}, or y: {"measure":"avg_int_rate"}").
   - **Titles follow what's shown:** a change that re-plots a chart (another mark, or an x or y that draws something different) gets a title written from the spec ("Average int_rate by State"). Adding only color keeps the title ("…, colored by Grade"). A title given explicitly wins.
   - **`chart.create { title, spec }`** adds a chart Tile that is only a Chart spec (source `chart`). It reads the Brief's view through roles, fields and measures, so it follows the Brief like a pack chart.
   - **Color groups** are drawn: a category of up to 8 values, in the validated categorical palette, in fixed order, with a legend. More than 8 is refused with what to do instead.
   - **Number and table charts** compile to a query (`compileQuery`) and are drawn from rows. A changed query fetches its rows again.
   - **The model's tool list:** the one-setting `tile.*` Tools (scale, topN, sort, labels, title, size, chart) leave it, since `chart.update` covers them. They stay for the tile menu and the no-model prompt rules, which write spec patches through them. `chart.update` carries their keywords, so search still finds it for "too many categories" or "make it wider".
   - **Worked examples:** Tools can now carry them. They're indexed for search and shown to the model under the loaded Tool. When chart Tools are loaded, the prompt adds a Chart spec cheat sheet, the columns with their field types and value counts, and the measures.
   - **Re-measuring:** a chart whose shape changes gets its Tile facts measured again, so crowded-chart defaults apply to re-plotted charts.
   - **Checked with qwen3.6-35b on LM Studio**, each in one `chart.update` call:
     - "can you change loans by interest rate to interest rate w.r.t state" → average interest rate by state, titled to match;
     - "show default rate by month colored by grade" → five colored lines with a legend;
     - "add a chart with the total amount lent as a single number" → a new number tile.
   - **Close values** (added after "all are 12, what could be better?"). A log scale doesn't separate values that sit close together, so there are two charts made for it:
     - **Dot plots:** `mark: "point"` puts categories down the left and dots on an axis zoomed to the data, sorted, with the average line. Bars must start at zero to be honest; dots needn't.
     - **Differences:** `relative: "average"` on a value shows each category minus the overall value (the same SQL over the whole view), around a solid zero line. Works for measures too. A sum or count (`additive` on a measure) and a lowest or highest are compared with the **average per category** instead: their overall value is a total or an extreme, which would put every category on one side of zero. The average covers every category, not only those shown.
     - **How you reach them:** the inspector has the kinds of chart (Bars, Dots and the others) under **Mark**, and **Values** (As is / vs average) under **Data**. The fixed prompt rules understand "as differences", "vs average" and "as dots". The model is told to use these, and never a log scale, when values are close.
     - **Checked:** on the sample, "show it as differences" gives −0.15 … +0.15 points around zero, which makes the 0.35-point spread between states readable.
   - **Chart mentions:** `@"Chart title"` (or `@word` when one word names one chart) names charts in a prompt. Typing `@` lists the charts; arrow keys and Enter or Tab insert a quoted title. `core/mentions.ts` resolves mentions to Tile ids:
     - one mention aims the prompt at that chart, like clicking its title, so no-model rules work on it ("@"Amount lent by state" top 5");
     - several are listed for the model;
     - a mention that names no chart gets a note.

     `@` is for things (charts). `/` stays free for commands later.
   - **Notes (annotations).** `notes` in the Chart spec. The model adds them with `chart.annotate`, and a person adds and removes them in the inspector. Three kinds:
     - **highlight:** top or bottom N by value, or categories by name. The rest fade to 25% opacity, and the highlighted values are printed beside their marks. Top and bottom are worked out from the data by a ranking query in the store (`rankQuery`, `resolveHighlights`), re-run when the chart or the data changes, so "the highest" stays true.
     - **callout:** a few words beside one category, printed as "words · value".
     - **line:** a dashed line at a value given as a parameter (a target or threshold), with its label in a legend under the chart; or the overall value, which names the chart's average line.

     **Numbers only come from the data:** note text may not contain digits (the compiler refuses it with what to do instead). Values beside marks are printed by the chart's own query; a line's number is the parameter it was given. Named categories are checked against the chart's categories before a note is added.
     Highlights and callouts work on category charts (bars, dots). Lines work on any chart with a value axis.

     **The average line.** Every bar, dot and line chart has a dashed orange line at its average, with its name and value written on it ("Average 5.58%"). It is the same value "vs average" uses as zero (`shape.overall`): the overall value for a rate or an average, the average per category for a sum or count. It reads the chart's view, so clicking or dragging on another chart doesn't move it. Stacked bars only get it when asked, and a histogram has no value axis to put it on.

     **Lines keep the measure's units, and the numbers come from the data:**
     - A line's value is in the measure's own units, even on a chart of differences ("a goal of 12%" sits at 12 minus the overall). The overall value itself sits at zero there.
     - On a chart of differences, the legend says what zero is: "Zero is the overall value · 13.64", "Zero is the average per addr_state · 18.66" (`resolveOveralls` in the store, one row per chart).
     - **Made-up numbers are refused:** a model's line must sit at a number in the person's prompt, or at `overall: true` (`madeUpLine` in llm/turns.ts). Before this, "annotate the average" drew a line at 10.5, a guess; the real average was 13.64.
     - **Off-scale lines are refused:** `chart.annotate` refuses a line more than twice the values' spread away from them, naming the range. A line that far out squashes every mark into a sliver.

     **Checked with qwen3.6-35b:**
     - "point out the highest and lowest states, and mark the overall average" → VA +0.18 and OR −0.17 highlighted, the rest faded, a line at the overall value;
     - "call out VA as the highest rate, and add a goal line at 0.1" → "Highest rate · 0.18" and a goal line.
   - **Interactions stay on the chart:** Mosaic binds each interactor (toggle, highlight, interval) to the mark just before it. So a chart's mark comes first, then its interactors, then reference lines and notes. A test checks this for every chart kind. Before, a reference line placed between a chart's mark and its interactors broke click-to-filter ("Missing channel: y").
   - **Run safety:** an unchanged retry of a call that already ran is skipped. When that's all the model does, the run stops and says why the change couldn't be made, instead of looping until the step limit. When a patch changes only x or y, the error says what the other channel still is and what the changed one was.
3. The task set, with your examples, run against your local model.
4. `data.describe`, `layout.arrange`, `data.derive`; `answer.show` takes a Chart spec (**built**: `core/questionSpec.ts`, and `compileQuestion` in `spec/compile.ts`).
   **Versions** (**built**, `spec/versions.ts`): the spec format, the compiler and each Domain pack have a number. A published Version names the three that made it, and `madeBy` gives back exactly those or refuses; it never takes the nearest. `spec/golden/` holds the SQL each writes and the rows it gives. Changing SQL that compiled before means a new number, the old code kept beside the new, and a new golden file.
   **Metadata of a Data Product** (**built**, `core/metadata.ts`): the schema of what is stored, made of the same parts as a share link's, but with no place for SQL, rows, results or a column's statistics. An unknown field is refused, not dropped. `datasets[]` is a list, of one for now, and every chart and question names its `datasetId`. `toMetadata` says what it left out, and why.
   **Roles** (**built**, `core/roles.ts`): one table, `MAY`, says the least role for each act, the least when the draft is your own, and what an agent never does. `leavesNoOwner` protects the last Owner.
   **Audit events** (**built**, `core/audit.ts`): each action has a list of the details it may record, and `auditEvent` throws on any other. They are IDs, counts, hashes and fixed words, so there is no field for a sentence, a row or SQL.
   **Stores** (**built**): `core/stores.ts` has the two interfaces, `MetadataStore` and `SnapshotStore`, written as actions. A store is made for the person signed in, so no call can say it is someone else. `core/memoryStores.ts` keeps both in memory: an action works on a copy of its workspace, which replaces the old one only once its Audit event is written. `core/stores.contract.ts` holds the tests every version of the stores must pass; both do. What the ADR leaves open, and they settle: `app/cloudStores.ts` is the Supabase version.
   - What you may not see is `missing`, the same as what isn't there. `refused` is only for what you can see.
   - A draft has a `revision`, and every action on it names the one you saw. A product has one draft at a time, and a version's number is never used twice.
   - A check by an engineer goes when what it was of changes: new data drops all of them, other words only their own. A draft can't be published while a question is unchecked. Whether unchecked definitions and words block too is for the review screen to settle.
   - A withdrawn or purged version is a line in the history, from Engineer up, that nobody can open.
   - A file goes when no draft or version names it any more.
   - **Shared measures** (**built**, `core/sharedMeasures.ts`, `app/measures.ts`): the workspace's list is in the `measures` table. The Brief holds a copy of each one it uses, with its `id` and `revision`, and so do the metadata and a share link. `withShared` puts them beside the pack's own, so everything that asks a pack for its measures or headline numbers gets them. Changing or removing one is refused, naming the Data Products that use it, until each is in `warned`.
   - **Data contracts** (**built**, `core/contract.ts`, `app/contracts.ts`): one for a product, in the `contracts` table, with a `revision` so that nobody writes over a change they haven't seen. `checkContract` is pure and takes what was measured; `brokenBy` measures the data that is open. `reviewNow` puts its breaks among the flags, so submitting, publishing and refreshing all check it.
   - **Expiry** (**built**, `core/expiry.ts`, `app/expiry.ts`): `products.expires_on` is a calendar day, compared with the reader's own. `publish` sets it in the same step, so the day of the version before never marks a new one.
   - **Refresh** (**built**, `app/refresh.ts`): reads a published version's link or ClickHouse query again, or a new file, puts only the last version's columns in a new snapshot, and saves it as the next draft with `renew`. It then runs `reviewNow` and raises what it finds as flags. It adds no database action. A stored address or query runs only for an Engineer who was shown it.
   - **In the app** (**built**): `app/person.ts` holds who is signed in, their workspace and role; `app/workspace.ts` finds and changes them; `ui/Welcome.tsx` stands before the app until both are known. Someone who was in before gets in at once, and offline, from what the browser remembers: it only decides what is shown, since the database checks each action. A Tool names the action it needs (`needs`), and `runById` refuses it to a role that may not. Without a Supabase project, as in `pnpm dev`, one test account and the in-memory stores take their place.
   - **Saved work** (**built**): `app/autosave.ts` keeps the work in the browser, apart for each person and workspace, and sends its metadata to the account 8 seconds after the last change. The newer of the two wins, over the same columns; charts written as SQL, notes and questions are only in the browser.
   - People join by an invitation to their email address. It works only for the account with that address, confirmed, and their name comes from that account. Nothing is emailed: the Owner tells them.
   - On Supabase, writing goes only through one database function for each action, and reading follows row-level security. The functions lock the workspace, so its events have no gaps and two saves can't both win.
   - The database checks metadata by the same schema as the app: `METADATA_SCHEMA`, written into a migration. Changing the schema needs a new migration, and a test says so.
   - The database can't delete a stored file itself. It says which files nothing names now, and the app deletes them. Until then nobody can open them, and `loose_files` finds what was missed.
5. `split` and `top`+`other` in the compiler, which closes the split-values and axis-range gaps. Filters have their own plan: see Filters below.

## Filters

"Can you filter out the east coast?" got: "there is no tool available for filtering charts". The person needs to be able to narrow the whole dashboard or one chart by prompt, see what's narrowed, and undo it. Cross-filtering (brush or click on a chart) already works through Mosaic's `$filter` selection, but it is temporary, and the model can't see or set it.

### Two shapes we considered

| | **A. Filters are data, compiled to views (chosen)** | B. Filters are Mosaic selection clauses |
| --- | --- | --- |
| Who owns the state | The Layout: `Layout.filters` for the dashboard, `ChartSpec.filter` for one chart | Mosaic `Selection` objects in the page |
| Undo, save, the model's view of the dashboard | Free: they're in the one undo history, saved with the Layout, and in the state the model reads | Kept beside the Layout and synced by hand |
| KPIs, Tile facts, highlights, overall values, answers | Read a view name, as today | Each would have to turn Mosaic's predicate back into SQL |
| Cross-filter "Clear filter" | Clears the brush only | Would also clear the filters the person asked for |

Shape B saves a view per filtered chart, but it splits one piece of state across two owners. Shape A keeps it with one owner: every reader asks one function which view a chart reads.

### One small language

```ts
// core/filter.ts — pure
type Value = string | number | boolean;            // dates as ISO text: "2024-01-01"
type Filter = ({ role: string } | { field: string }) & {
  keep?: Value[];          // only these values
  drop?: Value[];          // everything except these
  min?: Value; max?: Value; // a range, either end open, both ends included
  missing?: 'drop' | 'only';
  label?: string;          // what the person called it: "East coast". No numbers, like Notes.
};
```

- **One filter per column per scope.** Setting a column again replaces its filter. The model sees the current filters, so "also drop TX" sends the old list plus TX. Each change is one plain step to undo.
- **Concepts become values, shown to the person.** "East coast" is world knowledge: the model turns it into a list of states. The Tool checks every value against the column's real values and refuses ones that aren't there, naming some that are, as `chart.annotate` does for categories. The chip shows "State: not East coast (14)"; hovering lists the 14, so a wrong guess is easy to spot.
- **Compiled, never written as SQL by the model.** `filterSql(filters, ctx)` in the compiler resolves roles through the Brief, checks types (a range needs numbers or dates), and quotes every literal. The model can't put SQL into a view.

### Views: one function says what a chart reads

```
 raw ─► Brief view (pack.compileSelect)              Checks, Brief impact, Trust: never filtered
          └─► "shown"   = Brief view + dashboard filters       KPIs, answers, every chart
                └─► "tile_<id>" = shown + that chart's filter  only charts with their own filter
                       └─► Mosaic marks, with filterBy $filter (cross-filter on top, as now)
```

- `viewFor(tileId)` in the store is the one place that answers "which view?". Charts (`buildSpec`), Tile facts, `rankQuery`, `resolveOveralls`, the note checks, KPIs and the compile context's `view` call it instead of `pack().viewName`. So a chart of differences compares against the overall of what is shown, and "top 1" highlights the top of what is shown.
- **View names carry a short hash of their filters** (`shown_3fa1`). Mosaic caches query results by SQL text, so a view rebuilt under the same name would draw stale data. A new name makes new SQL. Old views are dropped once nothing reads them.
- **With no filters, nothing changes:** `shown` is the Brief view itself, and the 44 golden specs stay identical.

### Who sees filtered numbers

| Reader | Filtered? | Why |
| --- | --- | --- |
| Charts, KPIs | Yes | They're the dashboard |
| Answers (`answer.show`, `data.query`) | Yes, and the card says "Filtered: …" | An answer next to a filtered dashboard should match it. The model's SQL names the Brief view, and the guard runs it as `WITH "<view>" AS (SELECT * FROM "shown_…")`, so the model needs no second name |
| Checks, Brief impact, Trust | No | They judge the data and its definitions, not a slice |
| SQL explorer | No, unless the person names the view | It is the person's own SQL |

### Tools

| Tool | Args | Effect |
| --- | --- | --- |
| `filter.set` | `on` ("dashboard" or a chart), a column (role or field), then `keep`, `drop`, `min`/`max` or `missing`, and `label` | view |
| `filter.clear` | `on`, and optionally a column; without one, clears every filter there | view |

- Example prompts with their arguments: "filter out the east coast", "only 2024", "just grades A and B on this chart", "remove the filters".
- Prompt rules, no model: "clear filters" and "remove the filter".
- **Effect is view, but it is never quiet.** A filter changes every number on screen, so the line under the KPIs shows each dashboard filter as a chip (with ✕); a filtered chart gets a chip under its title. In Grill mode it is proposed like any view change. The KPI strip says "Filtered" while any filter or brush is on.
- **The model's state** lists the dashboard filters and each chart's own filter in one line each. The "not built yet" line in the instructions drops filtering.

### Cross-filter, later

The brush stays Mosaic's and stays temporary. Two later steps join it to the above:
1. **The model can see it:** the run's state includes the current brush as text ("brushed: State in CA, TX"). Then "why is this lower?" can refer to it.
2. **Keep it:** a "Keep as filter" button beside "Clear filter", and a `filter.keep` Tool. Each turns the brush into a `Filter` (a toggle into `keep`, an interval into `min`/`max`) and clears the brush.

### Built (steps 1 and 2)

- `core/filter.ts`: the type, checks, `filterWhere`, `describeFilter`, `setFilter`. `Layout.filters` with a `filters` op; `ChartSpec.filter`.
- Views: `syncViews` in the store makes `<view>_f<hash>` for dashboard filters and `<shown>_t<hash>` per filtered chart; `viewFor(tileId)` is read by charts, KPIs, Tile facts, highlights, overall values and the note checks. A filter that no longer fits is left out and its chip is struck through with why.
- `filter.set` / `filter.clear`. Values the data doesn't have are left out and named in the result; none at all is an error that lists the real values (the model retried "New York" as "NY" from it). "Clear filters" is a prompt rule.
- **The filters in force** are chips in the line under the KPIs, which is always there and one line high, so the filters and charts stay under the pointer. They are: the whole dashboard's, each chart's own (by chart title), and a brush or click selection ("Selection on a chart", not saved). Every chip has ✕; "Clear all" clears filters and the selection. A filtered chart also shows "This chart only: …" chips under its title. Hovering a chip lists every value.
- When a prompt names a chart, the filter tools are loaded with the chart tools; `chart.update`'s description says narrowing rows is `filter.set`'s job. Without that, the model coloured the chart by grade with top 2 instead of filtering.
- Checked with qwen3.6-35b: "can you filter out the east coast?" → State not NY, FL, MA, NJ, PA (KPIs 56,371 → 39,122 loans); "@"Default rate by month" filter this chart to grades A and B only" → a chart filter; ✕ and "clear filters" undo them.

### Built (step 3): answers follow the filters

- `answerScope(sql)` runs `answer.show`, `data.query`, the Q&A path and pinned answer Tiles over the dashboard's filtered rows: `WITH "<view>" AS (SELECT * FROM main."<view>" WHERE …) SELECT * FROM (<sql>)`. The guard checks the SQL as written. Chart filters and brushes don't apply to answers.
- SQL that reads around the scope (`raw`, or `main.<view>`) runs unfiltered, and the card says "Not filtered".
- The answer card says "Filtered like the dashboard: …" with the filters in force when it ran. A pinned answer re-runs when the filters change. The person's own SQL (explorer, SQL Tiles) is never filtered, and a SQL Tile says so while filters are on.
- Fixed with it: number and table charts on a filtered view were refused by the SQL guard as an unknown table.
- Checked with qwen3.6-35b: with PA, IL and FL filtered out, "Which 5 states have the highest default rate?" → MA, AZ, NY, TX, GA; clearing the filter changed the pinned Tile to PA, IL, FL, MA, AZ.

### Build order

1. `core/filter.ts` (the type, checks, `filterSql`) with tests. `Layout.filters` and a `filters` Layout op. `ChartSpec.filter`. Hashed views, `viewFor`, and every reader moved onto it. Golden specs unchanged.
2. `filter.set` / `filter.clear` with examples and value checks; the filter bar and chart chips; model state; prompt rules. Checked with your local model: "filter out the east coast", "only grade A on @…", "clear filters".
3. Answers read the filtered view and say so.
4. Cross-filter: the brush in the model's state, then "Keep as filter".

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

## Loading data

`loadFile` in `engine/duckdb.ts` fills the `raw` table from a file, or another table when it is one of several sources. `core/dataFormat.ts` tells the format from the name and the first bytes.

- **CSV** is read by the main engine. It looks at every row before settling the quotes and column types, because DuckDB's guess from the first rows fails on a first quote further down and silently rounds a first decimal further down. That check holds the file in memory, so above 500 MB only about the first 500 MB is checked (`csvRowsToCheck`).
- **Parquet and JSON** need a DuckDB extension, which the threaded build can't load, even from this app. A helper, a second single-threaded DuckDB, loads the bundled extension, reads the file and hands the rows over in Arrow, about 16 MB at a time. The table is first created with the helper's column types, so types such as `DECIMAL` and `UUID` are kept. The helper is then stopped, which frees its memory. Both engines load this way, so a file gives the same table in each.
- **The old table stays** until the new one is complete, and after a failed load.
- **Times with a time zone** are stored as UTC timestamps. Grouping them by month needs the `icu` extension, which the threaded build can't load either.
- **The limit is 2.5 GB of unpacked data.** An engine has at most 4 GB of memory. In Chrome, 2.6 GB (25 million rows of 10 columns) loaded and profiled in both engines, and about 3.1 GB stopped the tab from answering. A 980 MB Parquet file with 17 million rows took about 6 s to read and 12 s to profile, single-threaded.
- **No extension is ever fetched from DuckDB's website.** Both engines have automatic installing switched off.

**Links.** `core/dataLink.ts` turns a link a person copies into the address of the file, and `app/download.ts` fetches it, without cookies or a referrer. Only that website is contacted. There is no proxy, so a website that doesn't allow other sites to read its files can't be used. Like sharing, opening a link is not a Tool: a model can't make the app contact a website.

## Read-only SQL

All SQL from you or a model goes through `engine.guardedQuery`:

1. A second, empty DuckDB instance parses it with `json_serialize_sql`, which only accepts `SELECT` statements. It is single-threaded, like the helper that loads files, and it holds no data.
2. `core/sqlGuard` walks the parsed tree. Only `raw` and the pack's view are allowed. Table functions such as `read_csv`, and any file or URL, are refused.
3. Only then does the query run.

## Privacy

The model connection is classed as **local** if it points to `localhost`, `127.0.0.1` or a private network address, and as **cloud** otherwise. For a cloud connection, the prompt contains column names and types only. Sample values and statistics are sent only if you turn on "Share data values with this model". The Privacy panel shows exactly what was sent last time.

What agents see over MCP follows the same rule with a switch of its own, off by default, because an agent's words go to the company behind it. With values off, results, errors, filters and Tile facts lose whatever came from the data (`forModel`, `withoutValues`).

## The catalog, the docs and MCP

The Tool registry is the one place Tools are defined. `src/docs/tools.json`, the **Catalog**, is that registry as data: `catalog.test.ts` writes it, and fails when it is out of date. Two adapters read it and keep no list of their own:

- **The docs site** (`docs/site/`, made with VitePress) holds only a theme and pictures. Every page is made from the code when it starts, and lands in `docs/` beside the app:
  - an explanation is a `@guide` comment above the code it explains, and `src/docs/guide.ts` collects them into pages;
  - what the app already knows, such as the chart kinds, Question modes, limits and link services, is filled in from the app's own lists by name (`src/docs/facts.ts`), so each fact has one owner;
  - the tool reference is made from the Catalog by `src/docs/pages.ts`, and versions from `CHANGELOG.md`.

  `guide.test.ts` fails when a page names a button the app no longer has, a link leads nowhere, or a phrase said to work without a model doesn't. It can't tell when an explanation stops being true, so change the comment with the code below it. We didn't choose help texts as values imported by the docs: the screens can't be imported without a browser, so the texts would have ended up away from their code, and in everyone's download.
- **The MCP server** (`mcp/datapier-mcp.mjs`) is one file without packages. The build publishes it at `/datapier-mcp.mjs` with the Catalog written in.

```
agent ── stdin/stdout, MCP ──▶ datapier-mcp.mjs ◀── localhost, opened by the tab ── DataPier tab
                                (passes calls on)                                  (checks and runs them)
```

- **The server is a relay.** The data, the checks and the approvals are in the tab, so nothing about a Tool is decided twice. The server only knows names and argument schemas.
- **The tab connects to the server**, because a web page can't be connected to. It listens with `EventSource` and posts each answer back. Each agent starts its own server, on the first free port from 4517 to 4521, and the tab listens on all five.
- **Schemas can't depend on the file**, as agents read them once. Where a Tool takes one of the file's tiles or columns, the Catalog says text, and the tab checks it against the real choices when called. `dashboard.read`, which only agents have, lists them.
- **Opening a file.** `data.open`, also only for agents, takes a link and goes through the same code as the start page. With nothing open it loads at once. Otherwise it asks in every Question mode, Auto too, because Undo covers the Brief and the Layout but not the file. It isn't in `src/tools`, as those all work on the file that is open. Paths on the computer aren't taken: the server would have to read files for an agent that may not be allowed to itself.
- **Who may connect.** The server listens on this computer only, and refuses any website but DataPier's own address and local ones (`Origin` and `Host` are both checked). The tab connects only while its switch is on, and a reload turns it off. Other programs on the same computer are trusted, as they are with a local model server.

## Data Products

A Data Product starts as a Draft made from someone's dashboard, in `app/products.ts`. What is stored and who may do what is in [ADR 0004](./adr/0004-phase-2-publishing-and-metadata.md).

- **Choosing.** `spec/promote.ts` lists the columns, charts, words and questions, and works out which columns each needs from the queries the compiler writes for it. A column the definitions or the dashboard's filters read can't be left out. Columns that look like they say who someone is (`core/personal.ts`: by name, then by values) start unticked. The metadata is then read back as a reader will read it, from the chosen columns alone, and a chart that would say something else is left out.
- **What leaves the browser.** `writeSnapshot` writes only the chosen columns to the file, so no other can be in it. It is written before the last step, which shows its real size, and the same bytes are uploaded. Rows of a Live dataset are copied through a table of their own, so the open dashboard doesn't change.
- **Where it came from** is stored twice over: that it was a file, a link or ClickHouse, and when, for everyone; the address, the query and notes for the Engineers in `origins`, which readers can't open. An address loses everything after `?` and before `@`. The query runs again only when an Engineer refreshes the product, with their own sign-in, after it is shown to them.
- **Opening one** replaces what is on screen with its snapshot, checked against its SHA-256, and marks the state with `product`. While that is set, nothing is saved as the person's own work, which comes back when it is closed. A draft is saved only with **Save changes**, and only over the revision that was opened.
- **Submitting** (`ui/VersionReview.tsx`) makes a Review artifact in the browser, `reviewNow` in `app/products.ts`: the columns in and out, the hash of the file, what changed since the last version, and the Pre-flight checks. `core/reviewArtifact.ts` has its schema, which the database holds it to as well (`SCHEMA=write` rewrites the copy in the migration). The compiled SQL goes with it as one text, to a table of its own. It is only ever shown. Saving a change takes the draft out of review, so what is published is what was submitted. **Request changes** sends it back with a note.
- **Sent back** drafts of the person signed in are read with the list of products (`sentBack` in `useProducts`), and shown over their own dashboard in Explore (`SentBack` in `ui/Product.tsx`). Promoting to one saves over it with `saveDraft`, new data and origin included, so it needs no action of its own in the database: the product, the version number and the note stay, and checks of what changed go. It is saved over the revision that was there when the person saw what would be uploaded. A draft that wasn't sent back is never replaced this way.
- **A sign-off** is written with each publication: Maker, Checker, time, whether they checked their own work, the release note and the two hashes. Nothing changes or deletes it while its workspace exists. Purging a version deletes the SQL with the data, and keeps the sign-off.
- **Checking and publishing** happen in Build (`ui/Checking.tsx`). A check is a record beside the draft, not a change to it, and goes when what it was of changes. Every question must be checked, which the database holds to as well. Definitions and words that aren't are counted before publishing, and readers see such definitions as assumed. A published version is only read there, until someone edits it in a new version.
- **Preview** opens the stored draft with the role `viewer` for every screen (`asViewer` in `app/person.ts`). What is tried in it is dropped when it ends.
- **Trust** is one of three lines, worked out in `core/trust.ts` and shown by `ui/Trust.tsx`. A dashboard is verified while its charts, words and definitions are the published ones; filters and zooms don't count. An answer is verified only when it answers a checked question from its stored spec. In doubt it is a draft.
- **A published version is read** from a file whose SHA-256 is checked first. No SQL from a model or an agent runs on it: `answer.show` takes only a spec there, and the Tools that take SQL are refused. `#product=<id>` in the address opens the newest version, for people who may read it.
- **An Owner decides what stays published** in `ui/Versions.tsx`: withdraw, purge, public, the audit log and deleting the workspace. The database checks each one again. The log holds IDs and counts only; `core/auditWords.ts` puts today's names to them. A public product is read by its link, by anyone signed in, and only its newest version. Row-level security shows other workspaces nothing, so public products can't be listed; `get_published` answers for one ID.
- **No share link from a Data Product**: `createShare` refuses while one is open.
- **Without a Supabase project** the workspace is in memory with one fixed ID, so a reload finds the work saved in the browser.
- **The demo** (`app/demo.ts`) is the same, chosen on the sign-in screen for one tab. The choice is read before anything else loads, so the project's address is empty and nothing can ask it. Work goes to memory instead of the browser's storage, which may hold someone's own. Every way out goes through `askToLeaveDemo`, which always asks first.
- **The next version** is a new draft with the same file, or one made by `renew` in `spec/promote.ts`: the last version's metadata over new data with the same columns, with nothing confirmed.
- **Listed Connections** hold a name and an address. Signing in stays in each person's browser.

## Share links

A share link opens a dashboard with its data, for anyone who has the link and signs in, with any account. The person who made it can find and delete it later.

- **What is stored.** A copy of the loaded data (all rows and columns, as gzipped CSV) and a small document: the Domain pack, the Brief's choices, the Layout, and the column types. Prompts, answers not pinned, reasons and model settings stay behind. A link is a snapshot; later changes need a new one.
- **Only a person can share.** `createShare` in `app/cloud.ts` is the only code that uploads data for a link. It is deliberately not a Tool, so no model can call it. The dialog says how many rows and columns will be uploaded before the button does it.
- **Who can do what** is decided in the database, not the app: see `supabase/migrations`. Owners see and delete only their own links, 10 at most. Someone signed in can open a link by its exact id, and nobody can list them. A guest can do neither. A file can be read only while its link exists, so deleting a link cuts off the data. A file can be 10 MB, compressed, and uploads stop once 900 MB are stored in all, because the free plan holds 1 GB. Whoever owns the Supabase project can see every upload, and the dialog says so.
- **A link is not trusted.** Anyone can write one. `core/share.ts` drafts the Brief again from the data and takes over only choices that the data and the pack offer, and the Layout must match a strict schema. Text can't reach SQL where the chart language has fixed words. Pinned SQL goes through `guardedQuery` like any other.
- **Why CSV.** The threaded DuckDB build can't load its Parquet extension. Types are written down beside the CSV, and every value is quoted except missing ones, so empty text and missing stay apart (`core/share.data.test.mjs`).
- **Signing in** happens in a window of its own, because leaving the page would lose the loaded data. The dialog offers the providers that are switched on in the Supabase project.
- **The id is after the `#`** in the address, which browsers don't send to the web host.

Supabase's client is loaded on first use, after the sign-in screen is up.

## Running a local model

- **LM Studio:** load a model, then run `lms server start --cors`. The default address is `http://localhost:1234/v1`.
- **Ollama:** run `ollama serve`. The default address is `http://localhost:11434/v1`.

7–14B instruct models are the target. On a 32 GB+ machine, 27–35B models give better SQL.

Reasoning models served by LM Studio may return structured output in `reasoning_content` and leave `content` empty. The client reads either, so the reply isn't mistaken for invalid JSON.
