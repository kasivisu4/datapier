# Plan: MVP 1.0, from one person's dashboard to a published Data Product

Status: **main decisions locked** (24 December 2026), and **phase 2's on 25 December 2026** ([ADR 0004](./adr/0004-phase-2-publishing-and-metadata.md)); the rest stand as recommendations. Phases 1 and 1.5 are built. Phase 2 is [filed as issues](#how-phase-2-is-sliced).

Sources: the MVP 1.0 design doc and the v3 chat-first mock (both 22 December 2026), compared with the code at `b093d6c`.

## The short version

Today one person opens a file, settles what the numbers mean, and gets a live dashboard. The design doc adds a second person: an executive who reads what an engineer has checked.

Much of what the doc describes on screen exists in some form. What doesn't exist is the handoff: nothing is saved between visits, and there are no versions, teams or named reviewers. So this plan builds the handoff early, and changes the doc's order:

| Phase | Result | In the design doc |
| --- | --- | --- |
| 1. Shell and chat-first Brief | The new look and the executive's screen, on your own data | Phase 1 |
| 2. Publish and read | An engineer publishes v1; an executive opens it and gets reviewed answers | Part of phase 3 |
| 2.5. Usability fixes | The nine places where today's screens break the UX principles | New |
| 3. Review | Row-count funnel, definitions diff, flags that block publishing; shared measures, data contracts and refresh; then discussion threads | Rest of phase 3; measures, contracts, refresh and discussion are new |
| 4. Full dashboard | Headline numbers with trends, control bar, filter rail, links that keep filters, "What's running" | Phase 2 |
| 5. Forecasts, then acceptance | Published forecasts; what is left of joins; all eight criteria checked | End of phase 3; joins are new |
| Several sources | A workspace's registry of datasets; several sources cleaned and combined into one table. Pulled forward on 28 December 2026 ([ADR 0005](./adr/0005-several-sources-and-a-datasets-registry.md)) | New |

**Why publish before the dashboard work:** the trust footer needs a real reviewer, version and date. Until phase 2 it can only truthfully say "Draft — not verified".

## Who it is for

Four personas. The first three come from the design doc; the owner is implied by its roles. They are assumptions until real people have tried it. One person can be several of them: in a small team the engineer is often the owner too.

### Executive: reads and decides

- **Situation:** has a question before a meeting. Doesn't write SQL or build charts, and hasn't seen the data's definitions.
- **Goal:** a short answer they can repeat, and to know how far to trust it.
- **Today:** has to connect a model and load the file, or open a share link that names no reviewer and lands on a full dashboard.
- **MVP gives them:** a link that opens in Brief. An answer, one chart and one trust line; the dashboard is one click away.
- **Must never happen:** an unreviewed number looks reviewed, or a question they sent disappears.

### Engineer: builds and stands behind it

- **Situation:** owns the cleaning, the definitions and the models. Gets asked the same questions again and again.
- **Goal:** publish numbers once, know what changed before anyone else sees it, and stop answering repeats.
- **Today:** can settle definitions, check SQL and train models, but loses it all on reload and can't publish.
- **MVP gives them:** drafts that last, a review that shows dropped rows and changed definitions, and versions that never change under a reader.
- **Must never happen:** an edit changes what executives see before it is published, or their name is on something they didn't check.

### Analyst: has a source and a question

- **Situation:** works with data, or is trying the app for the first time. Has a file, link or ClickHouse table, or wants to start from something the workspace already has.
- **Goal:** a useful dashboard in minutes, with no data uploaded.
- **Today:** the best served of the four. The gap is what comes after: good work can't become a team's product.
- **MVP gives them:** the app they have now, a source picker that also lists the workspace's data, and "Promote to Data Product". They choose which columns, charts and questions go, and the draft says where the data came from.
- **Must never happen:** their data leaves the browser without them choosing it, or work they haven't promoted is shown to anyone else.

### Owner: answers for who sees what

- **Situation:** leads the data team, or is the engineer in a small one.
- **Goal:** the right people see the right products, and every exception has a name and a reason.
- **Today:** not served at all. Anyone with a share link can read every row.
- **MVP gives them:** members and roles, override notes, a way to withdraw a version, and a record of who did what.
- **Must never happen:** a published product can be opened by someone outside the workspace, unless an Owner made it public on purpose.

An **AI agent** isn't a persona. It works for one of these people, and it can never confirm a definition, verify, publish or invite.

| Persona | Starts in | Access role | Replaces today's "View as" |
| --- | --- | --- | --- |
| Executive | Brief | Viewer | Exec, and Risk when reading |
| Engineer | Build | Engineer | Data, and Risk when checking |
| Analyst | Explore | Any member for their own data; Analyst to promote | Analyst |
| Owner | Build | Owner | New |

A persona says where someone starts. A **role** says what they may do in a shared **workspace**, the team that owns the products. (Explore, Build and Brief are **modes**.) Keeping persona and role apart keeps the promise in the pillars that personas never restrict anyone.

**The four roles (locked).** Each can do everything the one above it can:

| Role | Adds |
| --- | --- |
| Viewer | Read published versions, run reviewed questions, ask their own. Never sees Build or a draft |
| Analyst | Promote a draft to Build, and edit, submit or delete their own drafts. Can't publish to executives |
| Engineer | Review any draft, preview it as an executive, confirm definitions, review questions, list shared connections (the address, never a password), verify and publish |
| Owner | Manage members and roles, withdraw a version, publish to the public, view the audit log, purge a version's data, override a blocking error with a note, delete any draft, delete the workspace |

A workspace always has at least one Owner: the last one can't leave, be removed or be given a lower role. Someone who signs in without an invitation creates a workspace and becomes its Owner.

## Goals

The MVP succeeds when all four hold. The targets are proposals to adjust.

| # | Goal | For | How we will know |
| --- | --- | --- | --- |
| G1 | A trusted answer without help | Executive | From opening a link, a new reader gets a reviewed answer in under a minute after signing in, and can say who checked it |
| G2 | Publish once, safely | Engineer | A draft never changes the live version; every error flag is fixed or overridden with a note before publishing |
| G3 | Explore as freely as today, once signed in | Analyst | After signing in, nothing asks for more before "Promote". No rows are uploaded until then, only the settings of the work ([decision 12](#12-how-is-saved-work-stored)). Every current `verify-datapier` journey still passes, with a sign-in first |
| G4 | Nothing shared by accident | Owner | Database tests show viewers can't read drafts, analysts can't publish, outsiders can't read anything that wasn't made public, a removed member loses access at once, and every shared action is in the audit log |

**When two goals conflict:** G4 first, then G2, G1 and G3. This follows the pillars, which put privacy first and trust second.

**Not goals:** replacing a BI tool, a dashboard for every team, or live data for readers.

## What the MVP has to update

Walking each persona through the design doc turned up steps it leaves out. They are now in the phases below, marked **(new)**.

| Persona | Missing from the doc | Update | Phase |
| --- | --- | --- | --- |
| Executive | Sent questions go to a queue, but no answer ever comes back | The engineer's reply becomes a reviewed question, and the reader sees it in Brief | 3 |
| Executive | No sign that the numbers changed since last time | One line on opening: "v3 since your last visit", with what changed | 3 |
| Executive | Layouts are checked only at 1440×900 | Brief can be read at phone width; the dashboard and Build stay desktop-only | 1 |
| Engineer | Next month's data, same definitions | Publish new data as a new version. Definitions confirmed on the old data ask to be checked again, as they do today | 2 |
| Engineer | Reviewed questions go out of date | Rerun them on every new version, and flag any that fail before publishing | 3 |
| Owner | Roles exist, but nobody can be added | Invite by email, set a role, remove someone | 2 |
| Owner | A wrong version is already live | Withdraw it; readers get the version before, or a notice | 2 |
| Engineer | Can't see what executives will see before publishing | "Preview as executive" in Build | 2 |
| Analyst | What "Promote" uploads isn't said | Show what will be uploaded and who can read it, before it happens | 2 |
| Analyst | No way to start from the workspace's data | A source picker with "Your data" and "From your workspace" | 2 |
| Analyst | Every column is uploaded, sensitive ones too | Choose the columns, charts and questions that go into the draft | 2 |
| Engineer | A draft doesn't say where its data came from | Promote records the source, the query and when it was pulled | 2 |
| Executive | Has no model to answer a question | Reviewed questions, which need none (decision 2) | 2 |
| Analyst | Work is lost on reload until it is promoted | Autosave in the browser, with nothing uploaded. From phase 2, its settings are saved to the account too, never its data | 1, 2 |
| Analyst | Only an engineer could promote | An Analyst role that can promote but not publish | 2 |
| Owner | Nobody can look up who did what | An audit log that can only be added to | 2 |
| Owner | A report meant for everyone has no safe way out | "Publish to public", for Owners | 2 |
| Engineer | The same measure is defined again in every product | Measures the team defines once and reuses | 3 |
| Engineer | Nothing says what a product's data must look like | A data contract per product, checked on every new version | 3 |
| Executive | Old numbers look current | An expiry date, and one-click refresh for the engineer | 3 |
| Everyone | Talk about a number happens elsewhere, over screenshots with no version | Threads on products and charts, with live chart cards and a notification bell | 3b |
| Engineer | Join fan-out is checked, but there is nowhere to declare a join | Combine several sources, with declared keys and checks (decision 11) | Several sources |

These parts of the project change with it:

| Where | Change |
| --- | --- |
| `src/core/personas.ts` | Four "View as" choices become the three modes |
| `layout.setPersona` Tool, its prompt words, the Catalog and docs | Replaced by one that switches mode |
| `CONTEXT.md` | Persona reworded; **Data Product**, **Version**, **Workspace**, **Mode**, **Role**, **Audit event**, **Snapshot**, **Reviewed question**, **Flag**, **Measure**, **Data contract**, **Lookup table**, **Join**, **Thread**, **Chart card**, **Block**, **Note**, **Takeaway** and **Focus mode** added |
| `src/core` | `MetadataStore` and `SnapshotStore` interfaces (decision 12) |
| Start page | Says DataPier again, not DataBrief (decision 3) |
| `docs/pillars.md` | Pillar 1 covers publishing and saved work as well as share links. Pillar 5 says that modes never restrict anyone, and that roles decide who may see drafts and publish |
| `docs/v1-scope.md` | Personas and publishing |

## Wireframes

These show what is on each screen and where, not how it looks. Colors and type come from the [style guidelines](./style-guidelines.md) and Grok's review of the built screens. Names and numbers are made up.

### The flow

![An analyst picks a source, builds a dashboard, asks questions and chooses what to promote. An engineer reviews and publishes it. An executive asks in Brief and opens the full dashboard. Questions Brief can't answer go back to the engineer. The owner manages people and versions.](./wireframes/0-flow.svg)

Each screen follows at full size, in the same order.

### Step 1: Explore and Promote (Analyst, phases 1 and 2)

![Explore in three steps: a source picker with your data and your workspace's sources, a dashboard with a chat, and a Promote dialog with the data's origin and what to include](./wireframes/1-explore.svg)

1. **Pick a source.** "Your data" is a file, a link or their own ClickHouse, and stays in the browser. "From your workspace" lists published Data Products, whose verified definitions come along, and connections an engineer has listed. Signing in comes before both. A listed connection shares its address only; each analyst uses their own sign-in.
2. **Build and ask.** Today's canvas, with the prompt bar at the bottom. Answers can be pinned to the dashboard or saved as questions. Everything here is a draft. Each chart card has a one-line source badge, such as `applications · 43,820 rows`; a click peeks at the definitions it uses and its SQL. Anything deeper stays in Build.
3. **Promote.** The source, query and pull time go with the draft, so an engineer can check them. The analyst picks the columns, charts and questions. Columns that may identify a person start unticked, and a chart that needs a left-out column is left out too. No data is uploaded until this is accepted.

The rail isn't drawn here. It is the same as in Build.

### Step 2: Build (Engineer, phases 2 and 3)

![Build: a preview button, the version's datasets and what they feed, rows kept at each step, definitions compared with the last version, and flags](./wireframes/2-build.svg)

1. Opens Brief and the full dashboard as an executive will see them, from the exact data about to be published.
2. Unavailable while an error is open in any dataset. Warnings don't block.
3. Each dataset, its state, and what it feeds. Selecting one shows its rows and definitions below. The sources it was made from are in the Datasets tab.
4. Rows at each step, with the unexplained drop called out.
5. Only changed definitions ask for a decision.
6. Checks, AI suggestions and readers' questions in one list, each saying where it came from.

### Step 3: Brief (Executive, phases 1 to 3)

![Brief on desktop and phone: a question, a short answer, one chart, a trust line and follow-ups](./wireframes/3-brief.svg)

1. What changed since the last visit. Hidden when nothing did.
2. Folded; opens to the SQL and row count.
3. One of the three footers. A click shows what was left out, the version and the snapshot.
4. Follow-ups. With no model connected, only reviewed questions appear here.
5. A question the product doesn't cover gets no number.

Viewers don't see Build in the rail.

### Step 4: Full dashboard (Executive and Analyst, phase 4)

![Full dashboard: headline numbers, a filter rail, a chart, a table and a folded drawer](./wireframes/4-dashboard.svg)

1. Headline numbers with a trend and what they are compared with.
2. Filters carried over from the chat, and kept in the address.
3. Selecting on a chart filters everything else.
4. A low share of measured values is marked where the number is.
5. Each chart's query and time, folded.
6. The chat stays closed until asked for (decision 7).

### Alongside: People and versions (Owner, phase 2)

![Owner's screen: people with their roles, and a product's versions](./wireframes/5-owner.svg)

1. Roles say what each person can do, in words.
2. Every version stays listed, with who verified it and any override note.

## What exists today

| Design doc | Today | Gap |
| --- | --- | --- |
| Explore: open a file, link or ClickHouse with no login | Works, plus Hugging Face datasets | "Promote to Data Product" |
| Chat answers with a chart and SQL | `AnswerCard` in `src/ui/Chat.tsx`; shows which definitions it used and whether each is confirmed | Chat as the front page; short answer first; trust footer; follow-up chips |
| Full dashboard with cross-filtering | `src/ui/Dashboard.tsx`, with drag, resize, chart editor and saved Filters | KPI sparklines, filter rail, filters in the address |
| What's running | Logs drawer has the queries | A view of it per chart, with raw and rollup rows |
| Semantic definitions | The Brief: open, assumed or confirmed; only a person confirms | Comparing two versions |
| Deterministic checks | Domain pack Checks (missing dates, bad amounts) | Row-drop, join and null checks; flags that block |
| Raw → Silver → Gold | Built: sources, their cleaning steps, and one Gold table that the charts read as `raw` | Recognizing sources, and an agent that drafts the steps |
| Several tables | Built: rows added and columns looked up, with declared keys | Refresh of every source |
| Versions, publishing | Undo history in memory; share links are frozen copies | All of it |
| Postgres with row-level security | Supabase, used only for share links | Workspaces, members, products, versions, reviews, audit events, flags, measures |
| Unfinished work | In memory only; lost on reload | Autosave in the browser |
| Roles | None. "View as" only changes what opens first | Viewer, analyst, engineer, owner |
| Charts from a spec | Charts are Chart specs, compiled to SQL. Answers, pinned answers and SQL tiles hold SQL text | Questions as specs too, and a version for the compiler |
| AutoGluon runner | Works: forecasts and row-level models, data by hashed reference | A forecast can't be pinned or published yet |
| Light and dark themes | Works, every color named once in `src/index.css` | New values; some text is 10px, below the doc's 11px minimum |

Three facts shape the work:

- **Explore is mostly today's app.** It can keep its canvas and bottom prompt bar. The workspace's sources and the choices in Promote are new.
- **There is no server today.** The browser talks to the model, ClickHouse and Supabase directly. Phase 2 keeps it that way: Supabase holds the accounts, metadata and snapshots, and its access rules do the checking.
- **The data's fingerprint isn't a content hash.** It is made from the name, row count and column maximums, so an edited file could keep the same one. Versions need a real SHA-256.

## Decisions

**Locked on 24 December:** 2, 3, 8 and 12, and the footers in 1. **Locked on 25 December, for phase 2:** 4, 9, 13, 14 and 15, the four roles above, and changes to 2 and 12. [ADR 0004](./adr/0004-phase-2-publishing-and-metadata.md) has the reasons. The others are recommendations, which the phases below assume.

### 1. When may an answer say "Verified"?

The doc puts "✓ Verified by Priya N." under every answer from a published product. But Priya checked the data and definitions, not the SQL a model wrote a second ago. That SQL can be wrong on verified data. The second pillar says passing checks is never presented as proof.

**Locked: three footers.**

| Footer | When |
| --- | --- |
| `✓ Verified by Priya N. · Data through Dec 20 · v3` | An engineer reviewed this question's spec and the SQL compiled from it, and it was published with the product |
| `Verified data v3 · this answer was not reviewed` | A model wrote the question's spec, using only the published view and confirmed definitions |
| `Draft — not verified` | Anything else; it goes to the engineer's queue |

### 2. Which model answers an executive?

Today each person connects their own model. Many executives won't, and nobody else's key can go in the browser.

**Locked:** both of these, from phase 2.

| Question | How it is answered | Footer |
| --- | --- | --- |
| Reviewed by an engineer | Its saved spec is compiled and run at once, with no model | `✓ Verified by [Name]` |
| Typed freely | The reader's own connected model writes a question spec; the browser compiles it and runs the SQL on the published snapshot | `Verified data vX · this answer was not reviewed` |

**Changed on 25 December:** phase 2 has no hosted model and no Supabase Edge Functions.

- **Reviewed questions need no model,** so an executive without one still gets answers, and they are the ones an engineer has checked.
- **Typed questions use the model connection the app has today,** local or cloud, with today's rules on what a model may see. With none connected, Brief says so, links to the settings, and still offers the reviewed questions.
- **Later, after phase 2:** connections to cloud model providers plug into that same layer.

### 3. What is each thing called?

**Locked:**

- **The platform is DataPier.** This matches the repo and doesn't clash with Brief. It replaces DataBrief, chosen on 16 December and still shown on the start page.
- **The modes are Explore · Build · Brief.** The person in Explore is an **Analyst**.
- **The team is a Workspace** (25 December). It has the members, products and settings. Until then the word meant Explore, Build and Brief, and the code still uses it that way.
- **The record of definitions is shown as Definitions.** The code keeps its names.

### 4. Where does published data live?

**Added by Kasi on 28 December 2026:** raw and cleaned source files may be kept there too, for their owner, Engineers and Owners only. A Viewer never gets one ([ADR 0005](./adr/0005-several-sources-and-a-datasets-registry.md)).

**Locked on 25 December:** a frozen snapshot in private Supabase Storage, behind `SnapshotStore`. It holds only the columns chosen in Promote, compressed, in a file named by its SHA-256. ClickHouse stays live in Explore and is copied into a snapshot on Promote. Live ClickHouse products wait, since readers would need credentials held on a server. Share links are capped at 10 MB compressed on the free plan, so publishing at that size suits rollups, not large raw tables. A higher cap means a paid plan.

A reader gets the whole snapshot, so access is per product, not per row. Anything some readers mustn't see is left out before publishing.

### 5. What is Silver?

**Overturned by Kasi on 28 December 2026.** Pipelines of several steps are in the MVP. Silver is one source after its own cleaning steps, and Gold is the one table made of them, which the dashboard reads. The rules are in [ADR 0005](./adr/0005-several-sources-and-a-datasets-registry.md).

The cleaning query of phase 3 stays: it is one optional step between the open data and the Brief's view, and with none the funnel shows two bars.

_Before:_ one optional step made of a cleaning query and any declared joins, and no multi-step pipelines in the MVP.

### 6. Which row drops raise a flag?

The doc blocks publishing above 5%. Its own example, 1,580 of 43,820 rows, is 3.6%, so it would pass. (The doc also gives that drop as 3,580 rows; the mock's numbers give 1,580.)

**Recommended:** over 5% is an error and blocks. Any smaller drop that no definition explains is a warning. Rows a definition leaves out on purpose are listed, not flagged.

### 7. Does the chat stay open beside the full dashboard?

The mock opens it at 350px. You earlier turned down an always-open side chat because it squeezed the charts. **Recommended:** closed at first, one click to open.

### 8. Colors and font

**Locked:** the [style guidelines](./style-guidelines.md). One neutral palette, with blue only for selection and focus, and Geist throughout. The current chart colors stay, because they passed the color-blindness and contrast checks; the doc's six haven't been checked. Grok reviews screenshots of each new screen, as now.

### 9. Can an engineer verify their own work?

The doc doesn't say. **Locked on 25 December:** yes, since small teams have no second person. The details behind the footer say when the author and the reviewer are the same, and so does the audit log. Requiring two people can come later as a setting of the workspace.

**Added on 25 December:** a light [maker and checker](#added-to-phase-2-maker-and-checker) flow in phase 2, where one person may still be both. Requiring a different reviewer is in phase 3.

### 10. Pull request 32

[kasivisu4/datapier#32](https://github.com/kasivisu4/datapier/pull/32) is a different redesign of the same screens and conflicts with `main`. **Recommended:** close it once this plan is agreed.

### 11. How far do multi-table joins go?

**Overturned by Kasi on 28 December 2026:** the deferral to phase 5 of the day before no longer holds. Sources are combined now, by hand, as [ADR 0005](./adr/0005-several-sources-and-a-datasets-registry.md) says. Three things changed in the rules below: rows can be added as well as columns looked up, up to 12 sources can be open instead of a main table and three lookup tables, and the result is a table of its own (Gold) instead of a part of Silver. The rest holds.

Most real questions need a second table, such as applications plus branches. But a wrong join silently repeats rows and inflates every total, so a join has to be declared and checked, not just written.

**Recommended:** one main table plus up to three **lookup tables**, joined in Silver.

- **Declared:** the lookup table, the key columns on each side, and how rows match: many-to-one or one-to-one. A model may suggest a join; only a person confirms it, like any definition.
- **Always a left join from the main table.** A join adds columns and never adds or drops rows, so the row count before and after must be equal.
- **Many-to-many is refused**, with the repeated keys shown. The fix is to clean the lookup table first.
- **One result.** Charts, questions and the Brief still read a single view, so they don't need to know about joins. A published version holds the joined result, not every source table.

This is stricter than the doc's 1% fan-out limit. With a declared many-to-one join, even one repeated key means a wrong total. The 1% limit stays for joins hand-written in the cleaning query, where the intent isn't known.

### 12. How is saved work stored?

**Locked:** two small interfaces in `src/core`, so the storage can change later without touching the app.

- **`MetadataStore`** is written as actions, not tables: `saveDraft`, `submitForReview`, `recordReview`, `publish`, `withdraw`, `getPublished`, `listProducts`. Each write fully succeeds or changes nothing, and is refused if someone else changed the draft first. Who is acting comes from the sign-in, never from the caller.
- **It holds metadata only, never rows** (25 December): chart and question specs, layout, styling, takeaways, definitions, roles, versions, reviews, audit events, and the comments people write with their chart cards' settings and filters. A strict schema lists every field allowed in; anything else is refused, not dropped quietly.
- **`SnapshotStore`** saves, opens and deletes the data files, each named by its SHA-256.
- **Two versions of each:** Supabase in `src/app`, and in-memory for tests.
- **Reviews and flags have their own tables.** Reviewed questions are part of the version they were published with.
- **Roles are read from the members table on every request,** not from the sign-in token. Removing someone takes effect at once, though data they already downloaded can't be recalled.
- **Work not yet promoted is saved in two places** (changed on 25 December). Its metadata goes to the person's account, where only they can open it. The data, query results, column statistics, chat and scratch notes stay in the browser, in IndexedDB. The browser's saved copy (`autosave.ts`) is never sent, because it holds results and column statistics; what is sent is built from the allowed fields.

### 13. How are charts and questions stored?

**Locked on 25 December:** one way for both. A chart and a question are each a declarative spec, and the compiler writes the SQL when it runs. There is no second path that stores SQL to run.

- **An engineer reviews the compiled SQL,** beside the spec it came from.
- **The compiler has a version,** and each published version records the one it was made with. A published version always gives the same numbers, even after the compiler changes.
- **What has no spec can't be promoted.** SQL tiles stay in Explore, and Promote says which were left out.

### 14. Who did what?

**Locked on 25 December:** an audit log that can only be added to. Each action writes one event in the same transaction, so neither exists without the other, and nobody can change or delete an event through the app.

- **An event says** who acted (a person, an agent or the system), their role at the time, the request, its number in the workspace's sequence, what it was about, and a few safe details: IDs, counts, hashes and fixed words.
- **It never holds** rows, SQL or secrets.
- **Owners can read it.**

### 15. Who can open it?

**Locked on 25 December:**

- **Everyone signs in first,** with Supabase, from the first screen and in every mode. This replaces the promise that exploring needs no account. The one exception, added the same day, is **Try the demo**: made-up data in that tab only, with nothing uploaded or kept ([#65](https://github.com/kasivisu4/datapier/issues/65)).
- **A Data Product is private to its workspace.** A share link can't be used to get around that: nobody but an Owner can make a product, or data that came from one, public.
- **"Publish to public"** is for an Owner. It is off by default, says what will be seen and by whom, and is recorded in the audit log.

## Phases

Each phase ends in something usable, with tests, a `verify-datapier` journey, docs and a changelog entry. For the docs, each phase also:

- runs `pnpm catalog`, which rewrites `src/docs/tools.json`, the list of Tools that the docs and the MCP server read
- updates the affected guides. The pages in `docs/site/guide/` and `docs/site/tools/` are generated and not in git, so the edits go in the `@guide` comments in `src/`, and in the Tools themselves
- updates the hand-written docs it affects in `docs/`, such as `architecture.md`, and the `README.md`

### The rule for every phase: everything is a typed Tool

Every new action in phases 1–5 is a Tool in `src/tools/`, called through `invoke`, as actions are today. Buttons, prompts and AI agents all use the same Tools, never a second path.

| Phase | Actions that become Tools |
| --- | --- |
| 1 | Switch between Explore, Build and Brief, Focus mode, open and close the full dashboard, set the dashboard's title and takeaway, add or edit a heading, text or note (`block.heading`, `block.text`), set a chart's takeaway |
| 2 | Promote, verify and publish, withdraw, publish to public, invite, set a role |
| 3 | Confirm or flag a definition in review, resolve or override a flag, refresh, post a comment or chart card, react |
| 4–5 | Add a headline number or control bar (`block.number`, `block.controls`), set filters from the rail, export, add a forecast to a version, declare a join |

- **Roles:** each Tool names the role it needs, and is refused without it. The database rules check again, because the browser can't be trusted alone.
- **Person-only Tools stay person-only.** Confirming, promoting, verifying, publishing, publishing to public, withdrawing, overriding and inviting are Tools with `model: false`, which `invoke` already refuses to an agent. They are listed in the docs, but never offered to a model. An agent may draft a comment; a person posts it.
- **Undo:** anything that changes only this browser can be undone. Shared actions can't; they have their own way back, such as withdrawing a version.
- **Listed automatically:** `pnpm catalog` adds each Tool to the docs and the MCP server.
- **Ready for live co-editing:** arguments and results are plain data, so the same calls can later be sent to other people and replayed.

### Phase 1: Shell and chat-first Brief

**Style:** this and every later UI phase follows the [style guidelines](./style-guidelines.md).

For: Executive and Analyst (G1, G3).

- [x] New color values in `src/index.css`, replacing the slate values and the start page's own theme. Measure contrast in both themes, chart colors included
- [x] **(new)** Avatars for people and the DataPier mark for the assistant
- [x] **(new)** Empty Brief: a centered prompt box with three starter questions, which moves to the bottom after the first one
- [x] Left rail (200px, folding to 56px): Brief, Build, Explore, Data Products, theme
- [x] Slim top bar: where you are, status, and the switch between chat and dashboard
- [x] Modes replace "View as". Explore keeps today's canvas, and its start page becomes the "Your data" half of the source picker. Build holds Review, Schema, SQL and Spec
- [x] Brief: one 760px column with the question, folded "Worked on" line, short answer, one chart, footer and follow-ups. Reuses the current run loop and answer card
- [x] "Open full dashboard" and Esc, keeping the same filters both ways
- [x] `+` in the prompt box: file, link, ClickHouse
- [x] **(new)** Brief can be read at phone width
- [x] The name DataPier back on the start page
- [x] **(new)** Source badge on every chart card in Explore: one line with the dataset's name and row count. A click opens a small read-only peek at its definitions and SQL
- [x] **(new)** Explore work is saved in the browser (IndexedDB): source, definitions, charts and questions, plus the data when it fits. If it doesn't, the app asks for the file again. Passwords are never saved here, and one click clears it

For dashboards that read like a report, as the [style guidelines](./style-guidelines.md#dashboards) describe. Mosaic and Observable Plot still draw every chart:

- [x] **(new)** Dashboard header: title, one-line takeaway, how fresh the data is, and its buttons. Each button appears in the phase that builds it
- [x] **(new)** Heading and text blocks on the grid, beside charts. People and AI add them with the same Tools
- [ ] **(new)** Complete chart cards: optional takeaway, ⓘ with the plain-English definition, direct labels, clearer tooltips, and quiet actions on hover. Comment appears in phase 3b *(Built: takeaway, ⓘ, quiet actions, source line. Still open: direct labels and clearer tooltips.)*

For brainstorming and sharing a screen on a call:

- [x] **(new)** **Focus mode** in Explore and Brief: one click hides the rail, top bar and notifications, leaving the live charts and the floating prompt box. Trust lines and "Draft" labels stay, so nobody on the call mistakes a draft. Esc leaves it
- [x] **(new)** **Notes** on the Explore canvas: small markdown cards beside the charts, for meeting notes and action items. They are the text block in its scratch state, saved in the browser with the rest of Explore; "Use on dashboard" turns one into published text
- [x] **(new)** From phase 2, Promote can carry notes along as context for the engineer. They start unticked, and a scratch note never appears on the published dashboard

**Done when:** on the sample loans, a question in Brief gives an answer, chart, SQL and a "Draft — not verified" footer, the dashboard opens and closes without losing filters, and a reload in Explore loses nothing, notes included. Every new action works from its button and through its Tool.

**Watch for:** `layout.setPersona` is a public Tool that agents can call. Removing it needs a minor version and a changelog note.

### Phase 1.5: A calmer dashboard and a Brief to present

**Status: FROZEN as of Dec 25, 2026.** No further enhancements go into Phase 1.5. All future enhancements move to Phase 2.

Work from here on follows the [Phase 2 Standing UX Design Principles](#phase-2-standing-ux-design-principles).

Approved after using phase 1. It replaces three things phase 1 built: Brief as a chat first, "Open full dashboard", and the settings menu at the top right. Decision 7 is settled by it: the dashboard has the full width, and the answers fold.

- [x] Filter controls that fit their data, chosen by the model, in Explore's rail and Brief's line
- [x] Headline numbers: compared with all rows under any filter, dashed new months, a structured **?**, and as much detail as the model or the person chooses, in cards of equal height
- [x] The chart's options docked beside it instead of a dialog, with the prompt in the prompt bar and the spec in the ⋯ menu
- [x] An answer and its chart together in Brief
- [x] Settings at the foot of the left menu, on a page of its own
- [x] Brief in larger type, with **Present**
- [x] The answers beside or below the dashboard, with a line to drag, folded until the first question
- [x] Every part of a chart can be selected
- [x] Text written on a chart: **built in Phase 2**
- [x] What Brief should show before any data is open: **built in Phase 2**, a list of what is published

#### Final Phase 1.5 item list (frozen)

What the checklist above came to, with what was added while using it:

1. **Suggested filters:** named slices of the data to click, each setting two or more filters at once as one Undo step. They are worked out from the dataset's columns, the Brief's labels and definitions, the groups in the data pack or saved in the Brief, the charts on the dashboard and recent questions. A connected model can fill gaps, and its proposals are checked against the data. An engineer can confirm, rename, change, remove or add one under **Review suggestions**. Single columns are under **Filter by column**, and the dashboard and its row count follow a range slider while it is dragged. Folded, the filters are a small button on the line just above where they were, so the charts get the full width
2. **Headline numbers:** cards of equal height, a small line by month with new months dashed, and a comparison with all rows. Compact or Detailed, for all of them or one at a time, or left to the model. Only the arrow and the change beside it have a color: soft green up, soft red down
3. **Chart options docked on the right**, replacing the dialog with five tabs. **Where these numbers come from** is in the same pane: the file and its rows, the definitions and the query
4. **Chart cards in Explore** that read like Brief's, and any one chart full screen in both
5. **One line with no border** at the top of each mode, replacing the 48px bar
6. **Brief to present:** larger type, **Present**, and each answer with its chart. The answers open to the right of the dashboard, with a thin line to drag, a centered start before the first question, and a box to ask in that floats at the bottom. On a narrow screen they open below instead
7. **Settings** at the foot of the left menu, on a page of its own
8. **Every part of a chart can be selected**
9. **DataPier's Vantage Point logo** (Perspective Jetty: a pier running out to the horizon), the name in two colors, and the line "Where data teams and decision-makers meet". The open left menu shows all three; folded, it shows the mark alone
10. **Six fixes from testing phase 1:** clean axes and flat bars when a value is zero, slider handles that stay inside the panel, a chart's row count that follows its own filter, filter numbers written the same way everywhere, no old numbers under a new filter, and filtering while a slider is dragged

#### Deferred from Phase 1.5 to Phase 2

- Signing in before using DataPier, with Supabase, and saving work automatically as metadata in Postgres. Today signing in is only for share links, and work is saved in the browser ([decision 12](#12-how-is-saved-work-stored) has the storage, and [decision 15](#15-who-can-open-it) the sign-in)
- Text boxes and notes written on a chart ("Text written on a chart" above)
- Starting in Brief before any data is open ("What Brief should show before any data is open" above)
- Any enhancement asked for after the freeze

### Phase 2 Standing UX Design Principles

Every screen from phase 2 on must meet these. They are requirements, not advice: a screen that breaks one is not done. They are Ben Shneiderman's Eight Golden Rules of Interface Design and his Visual Information-Seeking Mantra. The [style guidelines](./style-guidelines.md) say how things look; these say how they behave.

1. **Strive for consistency.** The same steps, actions, words and layout for the same thing in every mode.
2. **Seek universal usability.** Serve the engineer and the executive equally well, without either wading through the other's tools.
3. **Offer informative feedback.** Every action gets a clear answer, in proportion to what it did.
4. **Design dialogs to yield closure.** Each workflow has a clear beginning, middle and end.
5. **Prevent errors.** Limits and guardrails first, and a confirmation before anything destructive or with consequences.
6. **Permit easy reversal of actions.** Undo everywhere.
7. **Keep users in control.** Explicit choices, with no mode that traps and nothing that flips by surprise.
8. **Reduce short-term memory load.** Displays are simple and quick to scan.

**The mantra: "Overview first, zoom and filter, then details-on-demand."**

- **Dashboards:** headline numbers and charts first, then filters and selections, then definitions, rows and SQL when asked for.
- **Charts:** the whole shape first, then zoom or select a part, then exact values and where they come from.
- **Explore and Brief:** both open on the dashboard. Explore goes further into filters and options; Brief keeps the detail behind a question or a click.

#### Current UI areas that partially violate these rules (tracked for Phase 2.5)

From the [usability report](./reports/2026-12-25-usability-report.md) and a read of the code on Dec 25, 2026. None is fixed yet. They are [phase 2.5](#phase-25-usability-fixes), so that phase 2 stays on publishing and reading. A new screen in phase 2 still has to meet the principles.

- **Clear saved work** in Settings acts on one click, with no confirmation and no way back. Saving also stays off until other data is opened (rules 5 and 6)
- **Undo** has no button in Brief, though filters can be changed there (rules 1 and 6)
- **Status** differs for the same file: "Draft" in Explore, "Draft · 1 failed check" in Build, and only the row count at the top of Brief, where "Draft — not verified" is in the footer (rule 1)
- **A question without a model** gets "Connect LM Studio or Ollama in Model settings" in Explore, with nothing to click. Brief has a link (rules 1 and 4)
- **Arrow colors** go by direction alone, so a falling default rate is red although falling is good (rule 3)
- **Share** can be clicked where sign-in isn't switched on, and only then says links can't be made (rule 5)
- **Chart actions**, and − and + on Explore's headline numbers, show only on hover or keyboard focus, except on touch screens (rules 2 and 8)
- **On a phone**, only part of the first active filter fits, and the rest need a sideways swipe (rules 2 and 8)
- **Privacy** says "Model: none at http://localhost:1234/v1" when no model is connected (rule 3)

### Phase 2: Publish and read

Phase 2 also takes what was [deferred from phase 1.5](#deferred-from-phase-15-to-phase-2), and every screen follows the [standing UX design principles](#phase-2-standing-ux-design-principles).

For: all four (G1, G2, G4). The decisions are in [ADR 0004](./adr/0004-phase-2-publishing-and-metadata.md).

- [x] Decision record: publishing, snapshots, roles and what leaves the browser, with new wording for the first pillar ([ADR 0004](./adr/0004-phase-2-publishing-and-metadata.md))
- [x] **(new)** Questions stored as specs, like charts, and a version for the compiler (decision 13)
- [x] `MetadataStore` and `SnapshotStore` in `src/core`, with Supabase and in-memory versions, and a schema that lists every field allowed in (decision 12)
- [x] Supabase tables with row-level security: workspaces, members, products, versions, reviews, audit events. Every rule looks up the members table
- [x] **(new)** Audit log: one event in the same transaction as each action, with no way to change or delete one (decision 14)
- [x] The four roles: Viewer, Analyst, Engineer, Owner
- [x] **(new)** Signing in from the first screen, in every mode, and creating a workspace the first time (decision 15)
- [x] **(new)** Autosave of the work's metadata to the person's account. Its data stays in the browser
- [x] SHA-256 of each snapshot
- [x] Versions never change once published. Editing one starts a draft of the next
- [x] **(new)** A version holds a list, `datasets[]`, and every chart and reviewed question names its `datasetId`. The MVP allows one main dataset, plus its lookup tables from phase 5
- [x] **(new)** The source badge in Explore reads the chart's `datasetId`, and names the product and version when the data came from the workspace
- [x] **(new)** "Preview as executive" in Build: Brief and the full dashboard on the exact snapshot to be published, with a viewer's permissions and the "Draft — not verified" footer
- [x] "Promote to Data Product" in Explore, for Analysts and above; the draft is saved to the workspace and appears in Build
- [x] **(new)** "From your workspace" in the source picker: published Data Products, and connections an engineer lists in Build. Only the address is stored, never a password
- [x] **(new)** Promote records the source, the query and when the data was pulled
- [x] **(new)** Choose columns, charts, questions and notes in Promote. Left-out columns never leave the browser
- [x] Reviewed questions: the engineer keeps an answer, checks its spec and the SQL compiled from it, and publishes it
- [x] "Verify & Publish" (now "Approve & Publish"), recording who and when. Only a person can do it, never an agent
- [x] Readers open the published version by signing in, and can't open drafts
- [x] The three footers, with details on click
- [x] **(new)** The dashboard header shows who verified it, with their avatar and the version
- [x] **(new)** A new version asks the engineer to check every written takeaway and text block again
- [x] **(new)** Before "Promote" uploads anything, show what is uploaded and who can read it
- [x] **(new)** Publish new data under the same definitions, as a new version
- [x] **(new)** Invite someone, set their role, remove them
- [x] **(new)** Withdraw a version, and purge its data (Owner)
- [x] **(new)** Delete a draft and its uploaded data: your own as an Analyst, any as an Owner
- [x] **(new)** "Publish to public", for Owners, recorded in the audit log (decision 15)
- [x] **(new)** Text boxes and notes written on a chart (deferred from phase 1.5)
- [x] **(new)** What Brief shows before any data is open (deferred from phase 1.5)
- [x] Viewers don't see Build
- [x] **(new)** Typed questions on a published version, with the reader's own connected model. Without one, Brief says so and offers the reviewed questions (decision 2)

**Done when:** an analyst promotes a draft, an engineer previews it and publishes it as v1, the reader sees the same numbers as the preview, and an executive with no model of their own reads it and runs a reviewed question, with no model call. With a model connected, a typed question gets an answer that says it was not reviewed. A v2 draft changes nothing for the reader until it is published. Tests show that a viewer can't read a draft, an analyst can't publish, a removed member is refused at once, and no rows or query results reach the stored metadata.

#### Added to phase 2: maker and checker

**Decided on 25 December 2026, after the checkpoints below were built, and built the same day in a pull request of its own.** The rules are [22 to 28 in ADR 0004](./adr/0004-phase-2-publishing-and-metadata.md#maker-and-checker), with [open questions](./adr/0004-phase-2-publishing-and-metadata.md#from-maker-and-checker-rules-22-to-28) where they meet what is built. The four roles don't change. Work is tracked in [#57](https://github.com/kasivisu4/datapier/issues/57), [#59](https://github.com/kasivisu4/datapier/issues/59) and [#53](https://github.com/kasivisu4/datapier/issues/53).

A **Review Artifact**, made automatically and frozen with each version:

- [x] Data and PII manifest: columns included and left out, with left-out PII highlighted; row count; where the data came from; the snapshot's SHA-256; and what changed since v(N-1)
- [x] Every chart spec and reviewed question spec, beside the exact compiled SQL that runs when it is read
- [x] Pre-flight checks, each pass, warn or fail: unconfirmed definitions, columns with many missing values, broken charts, stale takeaways

The flow and its confirmations:

- [x] Maker, "Submit for review": an optional short release note ("What changed in v2"), and a confirmation of what is uploaded, before it is
- [x] Checker, "Approve & Publish" or "Request changes": an Engineer approves, or sends the draft back to the maker with a short note
- [x] A last confirmation in plain English right before publishing, such as "Publishing v2 to Workspace · 3 PII columns excluded · 4 reviewed Q&A specs"
- [x] "Publish to public": the Owner types the Data Product's name first
- [x] A sign-off record that never changes: maker, checker, timestamp, `self_verified`, release note, snapshot hash and compiled SQL hash. Checking your own work stays allowed

Not in phase 2: a strict four-eyes setting and exported compliance packets. Both are in [phase 3](#phase-3-review).

**Done when:** a checker sends a draft back with a note, the maker submits it again with a release note, and it is published with a Review Artifact and a sign-off that nobody can change. When one person does both, `self_verified` is true. A product can't be made public without typing its name.

#### How phase 2 is sliced

Milestone: [Phase 2: Publish and read](https://github.com/kasivisu4/datapier/milestone/6). Phase 2 is built in this order on the branch `claude/mvp-1-phase-2-e3fc67`, and ships to `main` as **one pull request** that closes every issue below. The issues are checkpoints inside it, not pull requests of their own, although their titles say PR: each is finished with its tests before the next one starts, in one commit per feature.

| Checkpoint | What | Needs | Issue |
| --- | --- | --- | --- |
| PR 0 | The decisions: this plan, the pillars, the glossary and [ADR 0004](./adr/0004-phase-2-publishing-and-metadata.md) | – | – |
| PR 1 | Questions as specs, a versioned compiler, and text on charts | PR 0 | [#52](https://github.com/kasivisu4/datapier/issues/52) |
| PR 2 | MetadataStore, SnapshotStore, four roles and the audit log, in memory | PR 1 | [#53](https://github.com/kasivisu4/datapier/issues/53) |
| PR 3 | Supabase tables, access rules and private snapshot storage | PR 2 | [#54](https://github.com/kasivisu4/datapier/issues/54) |
| PR 4 | Sign in first, create a workspace, people and roles, saved work | PR 3 | [#55](https://github.com/kasivisu4/datapier/issues/55) |
| PR 5 | Promote to Data Product, and sources from your workspace | PR 4 | [#56](https://github.com/kasivisu4/datapier/issues/56) |
| PR 6 | Review and Verify & Publish in Build | PR 5 | [#57](https://github.com/kasivisu4/datapier/issues/57) |
| PR 7 | Reading a published version in Brief | PR 6 | [#58](https://github.com/kasivisu4/datapier/issues/58) |
| PR 8 | Owner controls: withdraw, publish to public, purge, audit log | PR 7 | [#59](https://github.com/kasivisu4/datapier/issues/59) |
| PR 10 | Security review, and the whole flow checked | PR 8 | [#61](https://github.com/kasivisu4/datapier/issues/61) |
| Added | [Maker and checker](#added-to-phase-2-maker-and-checker) | PR 8 | [#53](https://github.com/kasivisu4/datapier/issues/53), [#57](https://github.com/kasivisu4/datapier/issues/57), [#59](https://github.com/kasivisu4/datapier/issues/59) |

There is no PR 9. It was a hosted model for typed questions, dropped from phase 2 ([#60](https://github.com/kasivisu4/datapier/issues/60), decision 2).

### Phase 2.5: Usability fixes

For: everyone.

- [ ] The nine areas listed under [Current UI areas that partially violate these rules](#current-ui-areas-that-partially-violate-these-rules-tracked-for-phase-25) ([#62](https://github.com/kasivisu4/datapier/issues/62))
- [ ] **(new)** **HTML or PNG blueprint to a live dashboard** ([#64](https://github.com/kasivisu4/datapier/issues/64)). An uploaded file is a blueprint for layout and looks only, never a source of data
  - **HTML first,** parsed as untrusted DOM and text. Its JavaScript never runs. **PNG screenshots second,** through a model that can read images
  - Takes from it the KPI cards, chart types, groupings, titles, filters and layout grid
  - Binds them to the columns of the data the person has loaded, through DataPier's typed Tools and specs
  - A metric or column that matches nothing becomes a card that says **"Needs column mapping"**. Columns are never made up

**Done when:** each of the nine is fixed and checked in the app, or the reason for leaving it is written there. A blueprint gives a dashboard whose every number comes from the loaded data, no script in the file runs, and what didn't match says "Needs column mapping".

### Phase 3: Review

For: Engineer and Executive (G2, G1).

- [x] Flags table, with the same row-level security
- [x] Optional Silver query, and row counts at each step
- [x] Funnel with the dropped rows one click away
- [x] Definitions compared with the last published version, with Confirm and Flag
- [x] Fixed checks: rows dropped, fan-out over 1% in hand-written joins, missing values up 10 points
- [x] Flags suggested by a model, marked as such; these never block on their own
- [x] Errors block publishing. An owner can override with a note, which readers can see
- [x] Out-of-scope questions arrive in Build as flags. The reader is told the question is sent
- [x] **(new)** A reply to a sent question becomes a reviewed question, shown to the reader who asked
- [x] **(new)** Reviewed questions rerun on each new version; one that fails raises a flag
- [x] **(new)** "v3 since your last visit", with what changed
- [x] **(new)** Strict four-eyes: a workspace setting, "Require a different reviewer"
- [x] **(new)** Compliance packets: a version's Review Artifact and sign-off, exported as PDF or JSON

Then the data layer, in this order:

- [x] **(new)** **Measures** the team defines once: name, formula and unit, confirmed by a person and reused across products. Each version keeps its own copy, so a later change never alters published numbers
- [x] **(new)** **Data contract** per product: columns and types, the unique key, allowed missing values and how long the data stays current. A model may suggest it; an engineer confirms it. A break is an error flag
- [x] **(new)** **One-click refresh:** pulls the source again with the engineer's own sign-in (or asks for the new file), checks the contract, reruns the reviewed questions and makes a draft. A person still publishes it
- [x] **(new)** **Expiry date** from the contract. After it, every answer says the data is out of date, and the engineer sees it in Build

**Done when:** a 6% unexplained drop blocks publishing, a 3.6% one warns, and an override shows its note. A question sent by a reader comes back to them answered. Two products share one measure, a refresh with a missing column is blocked, and an expired product says so to its readers.

<a id="phase-3c-discussion"></a>

#### Phase 3b: Discussion

People can talk about the numbers where the numbers are. It needs only the products and roles from phase 2, so it doesn't wait for the rest of phase 3.

- [x] **(new)** A thread on each Data Product and each of its charts, with replies and @mentions of the workspace's members. The same thread shows in Explore, Build and Brief
- [x] **(new)** **Chart cards** in comments: a live chart instead of a screenshot, stamped with the product, version, active filters, and Verified or Draft. It stays on that version when a newer one is published, and says so if the version is withdrawn
- [x] **(new)** A card stores the chart's settings and filters, never its rows. It opens with the reader's own access, so someone who can't open the draft sees only that a draft was attached
- [x] **(new)** A bell with an unread count, for @mentions, replies, drafts promoted to Build and new versions published
- [x] **(new)** Supabase tables for threads, comments and notifications, with Realtime for live updates. The same members-table rules apply: viewers see threads on published versions only
- [x] **(new)** Who is viewing now, in the header of published products, using Supabase Presence. Only the workspace's members see it, and it isn't recorded
- [x] **(new)** Online dots and instant replies, as the [style guidelines](./style-guidelines.md#liveness-between-people) describe
- [ ] **(new)** Emoji reactions and a toast for new versions, as the same guidelines describe. Both were optional in the first build. The bell already announces a new version
- [x] **(new)** Work not yet promoted has no thread, because it never leaves the browser

A comment never verifies anything. A question sent from Brief still goes to Build as a flag, and its answer still becomes a reviewed question.

**Done when:** an executive mentions an engineer on a chart, the engineer's bell shows it without a reload, and the attached card opens the same version and filters. Tests show that a viewer can't read a draft's thread or card.

### Phase 4: Full dashboard

For: Executive and Analyst (G1, G3).

- [x] Headline number blocks: big number, change, what it is compared with, and a small trend line
- [x] **(new)** Control bar block: date range buttons, segment pills and Reset. It sets the same filters as the rail
- [x] Filter rail with search, counts and share bars. The model or a person chooses its columns; no fixed rule does
- [x] Filters in the address, so a link reopens the same view
- [x] Table with share bars and a "<50% measured" badge
- [x] "What's running" drawer: each chart's query and time, raw and rollup rows
- [x] PNG and CSV export
- [x] Measure cross-filtering on 1 and 10 million rows against the 100 ms target ([timings](reports/2026-12-27-crossfilter-benchmark.md): mostly not met)

**Done when:** a filtered link opens the same view for another reader, and the timings are written down, met or not.

### Phase 5: Forecasts, then acceptance

For: everyone (G1–G4).

- [ ] Forecasts and predictions as part of the dashboard: [#8](https://github.com/kasivisu4/datapier/issues/8), then [#38](https://github.com/kasivisu4/datapier/issues/38)
- [ ] A published version carries its forecast and model run, so readers need no runner
- [ ] A failed run is recorded and leaves the published version alone
- [ ] All eight acceptance criteria as `verify-datapier` journeys, in both themes at 1440×900

**Done when:** all eight pass, or each exception is written here.

#### Joins in Silver (moved from Phase 3b)

Moved here from phase 3 by Kasi's decision on 27 December 2026. The rules are in [decision 11](#11-how-far-do-multi-table-joins-go).

**Pulled forward by Kasi on 28 December 2026.** The ticked items came with [ADR 0005](./adr/0005-several-sources-and-a-datasets-registry.md); the others stay here.

- [x] **(new)** Load other sources beside the first. Files and datasets of the workspace, not Live datasets
- [x] **(new)** Domain packs read the combined table. It takes the place of `raw`, so they didn't have to change
- [x] **(new)** Declare a join: lookup table, keys, many-to-one or one-to-one
- [x] **(new)** Checks, run in DuckDB. Errors: a repeated key in a lookup table, a changed row count, or key types that don't match. Warning: main rows with no match, with the count
- [ ] **(new)** The funnel shows each join, with rows in, rows out and share matched
- [ ] **(new)** The definitions comparison includes joins, so a changed key shows up in review
- [ ] **(new)** A version records each lookup table's source and SHA-256
- [ ] **(new)** Refresh pulls the lookup tables too

**Done when:** loans joined to branches keep the same row count and total amount. One repeated branch ID blocks publishing and is shown. A branch ID with no match warns.

#### Parked in phase 5

Custom MCP servers and editable `.md` tool and skill files are parked here (27 December 2026). They aren't designed yet.

## First after the MVP: dashboards with several sources

Charts on one dashboard can come from different main datasets. The `datasets[]` list from phase 2 means published versions need no rewrite; the cap is lifted.

- **Reviewed per dataset, published together.** Each has its own rows, definitions, contract and flags. One open error blocks the whole version.
- **Filters** reach only charts whose datasets share a field that a person has confirmed means the same thing. Other charts say they aren't filtered.
- **Each chart shows its own "data through" date.**

It waits because a dashboard reads one table today, and combining sources already covers many of these cases.

## Not in the MVP

- Dashboards with several main datasets (the milestone above)
- Figma-style live cursors and co-editing. They can be added later over Supabase Realtime by sending the same Tool calls to everyone on the canvas; two people changing the same thing at once still needs its own rules
- Slack-like channels, direct messages, and alerts sent to Slack or email. Phase 3b keeps to threads and an in-app bell, which these can build on later
- Live ClickHouse products for readers, and the server that would hold credentials
- Different rows for different readers of one product. That needs queries run in the warehouse, or a snapshot cut per group
- Metadata stored in a customer's own database. Decision 12 leaves room for it, with Postgres first
- Raster density maps and `Play`: the chart language has no raster mark yet
- Many-to-many joins, joins between two main tables (such as loans and payments), lookups of lookups, and joins on Live datasets
- S3 sources, scheduled refresh, and a reviewer role separate from owner
- A model DataPier hosts for readers. Connections to cloud model providers come after phase 2, in today's model layer (decision 2)
- The doc's service classes as a separate layer. Versions, review and publishing go in `src/core` as pure code, with Supabase calls in `src/app`, like sharing today

Existing work: Predictions [#38](https://github.com/kasivisu4/datapier/issues/38) joins phase 5, along with [#8](https://github.com/kasivisu4/datapier/issues/8) (room for new columns), which it needs first. The rest of Enrichment (#9–#11), the later Predictions steps (#39, #40), problem reports (#23–#25) and live sharing ([#7](https://github.com/kasivisu4/datapier/issues/7)) wait.

## Biggest risks

1. **"Verified" on a wrong answer.** One would cost more trust than the footer earns. Decision 1 is the guard.
2. **Phase 2 is now the largest phase.** It ships as one pull request, so nothing is tried by others until all of it is ready, and the branch has to keep up with `main`. The checkpoints keep each step small and tested. Try phase 2 with a real executive before building phase 3.
3. **Access rules.** Published company data needs stricter rules than share links, which anyone with the link can open. "Publish to public" opens a door on purpose, so it needs the same care. Phase 2 needs its own security review.
4. **Joins growing into a modelling tool.** Looker and Power BI already do that well. Decision 11 keeps joins to what a reviewer can check at a glance.
5. **Signing in first.** Every visit now depends on the sign-in service, and people trying the app for the first time meet a sign-in before a chart. Keep that screen short, and say what is saved and what never leaves the browser.
