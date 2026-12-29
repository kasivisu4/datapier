# DataPier

An open-source data analytics framework built on Mosaic, with a ready-to-use app, where a person works with an agent to explore their own data and build interactive dashboards from it.

## Language

**Brief**:
The record of what the user means a dashboard to show, and the only editable source of truth for it. Everything built is derived from the Brief, and changes to what is built do not flow back into it.
_Avoid_: Spec, requirements, config

**Mosaic spec**:
The declarative description of a dashboard that is generated from the Brief. It can be exported and edited, but is then no longer covered by the Brief.
_Avoid_: Spec (unqualified)

**SQL tile**:
A dashboard tile pinned from hand-written SQL. It is visibly marked as outside the Brief, so the Brief's definitions do not apply to it. It has no spec, so it can't be promoted.
_Avoid_: Custom tile, query tile

**Field status**:
How settled one field of the Brief is: **open** (no value yet), **assumed** (has a value the user has not confirmed, including one inferred from the data), or **confirmed** (the user has acted to accept it).
_Avoid_: Confidence, state

**Definition**:
A named meaning for a metric or field, such as what counts as a default, saved with the dataset rather than with one Brief.
_Avoid_: Metric, formula, rule

**Question mode**:
How much the agent asks, and how much it may change on its own: **Hybrid** (the default; a few questions about fields that affect numbers; presentation changes apply, meaning changes are proposed), **Auto** (no questions; changes apply, and meaning changes stay assumed) or **Grill** (works through more of the open and assumed fields; every change is proposed).
_Avoid_: Interview mode, strictness

**Check**:
A Tool that tests a result against the data or the Brief. A result whose checks have not finished is **unchecked**, never shown as passing.
_Avoid_: Validation, test

**Temporary answer**:
The response to a follow-up question: a Tile marked temporary, which leaves the Brief and the saved Layout unchanged unless the user pins it. A request to change something is not a follow-up question; it produces Edits.
_Avoid_: Preview, draft

**Edit**:
One typed, undoable change to the Brief or the Layout, produced by a Tool. Edits to the Brief change what numbers mean; Edits to the Layout change only how things are shown. Question mode decides whether a model's Edits apply at once or become a Proposal.
_Avoid_: Command, action, mutation

**Run**:
What one prompt starts: the model calls Tools on a draft copy of the Brief and Layout until it is done. Its Edits are then applied together or proposed together.
_Avoid_: Session, chain

**Proposal**:
The changes from a run that Question mode says the user must approve, listed together, each with a box to leave it out and, for a Brief change, the headline number before and after. Approving a Brief change confirms that field.
_Avoid_: Suggestion, draft

**Panel**:
One self-contained part of the app for working with the data, such as the dashboard, the Brief or a SQL editor.
_Avoid_: View, widget

**Layout**:
A saved arrangement of the dashboard's Tiles, and how each is drawn, that the user can change by hand or with Edits. It never changes what a number means, except through a Tile filter, which is labelled.
_Avoid_: View, workspace

**Tile**:
One chart, number or table in the dashboard, drawn from the Chart catalog. A Tile built from the Brief follows it; a SQL tile does not.
_Avoid_: Widget, card, visual

**Measure**:
A governed number a Domain pack publishes (later also the Brief's Definitions), such as a rate or a total: a name, an aggregate SQL expression over the view, and the Brief fields it rests on. Charts, answers and the model refer to it by name instead of rewriting its formula.
_Avoid_: Metric, KPI formula

**Shared measure**:
A Measure an Engineer defines once for a Workspace: a name, a unit, and a formula that is a small structure naming columns, never SQL. A dashboard that uses one, and each Version, holds its own copy, so changing it on the list never changes a published number.
_Avoid_: Global metric, semantic layer

**Chart spec**:
What a Tile shows, in DataPier's own small chart language: a mark, which fields go to which channel (x, y, color, facet) with their aggregate, binning or time grain, and any filters. The model and the person write Chart specs; a compiler turns them into a Mosaic spec, choosing axes and readable defaults. Pack charts are Chart specs too.
_Avoid_: Encoding, chart config, Vega-Lite spec

**Note**:
An annotation on a chart, part of its Chart spec: a highlight (top or bottom by value, or named categories), a callout beside one category, a labelled line, or a few words placed on the plot. Note text never contains numbers; numbers on a chart come from the data. A **scratch note** is something else: a card on the dashboard for the person working there, never shared and never shown to readers.
_Avoid_: Annotation layer, comment

**Filter**:
Which rows a view shows: keep or drop some values of one column, or a range. A dashboard Filter is part of the Layout and applies to every chart and KPI; a chart Filter is part of that chart's Chart spec and narrows it further. Filters never change the Brief, and Checks ignore them. A brush or a click on a chart is a cross-filter: it stays on screen until cleared and isn't saved, unless the person keeps it as a Filter.
_Avoid_: Slicer, where clause, segment

**Share link**:
A link that opens a copy of a dashboard, with its data, for anyone who has it. It is a frozen copy: changes on either side don't reach the other. Only a person can make one. It is not a way to publish a Data Product, and has no reviewer.
_Avoid_: Publish, export, invite, Snapshot

**Mention**:
A chart named in a prompt with @, as @"Chart title". One mention aims the prompt at that chart; several are passed to the model.
_Avoid_: Tag, reference

**Connection**:
A saved address of a database outside the browser, such as ClickHouse, that a person signs in to. DataPier only reads through it, never changes data there.
_Avoid_: Data source, integration, link

**Live dataset**:
A dataset whose queries run in a Connection, so it can be far larger than the browser could hold. Only what works there is offered; the rest is shown as unavailable, with the reason.
_Avoid_: Remote table, direct query

**Loaded dataset**:
A dataset copied into the browser, from a file, a link, Hugging Face or one query through a Connection. Everything in DataPier works on it.
_Avoid_: Local table, import, extract

**Derived view**:
A named, guarded SELECT over the Brief's view, which a chart can draw from. It is outside the Brief and labelled so, like a SQL tile.
_Avoid_: Dataset, table, transform

**Enrichment**:
A step that adds a new column to a dataset by running a machine-learning model, such as a Hugging Face model, over existing columns. It records which model made the column, and it is never the connected model the person chats with.
_Avoid_: ML model (for the step), prediction, AI column

**Tile facts**:
What the data looks like in one Tile, such as how many categories it has or how skewed its values are. A Tool computes them; suggestions and prompts both read them.

**Tool**:
A repeatable operation that uses no model, such as profiling the data, running a check or changing a Tile's scale. Every action in the app is a Tool; the UI and the model call the same ones, and a few, such as confirming a field, only a person may call.
_Avoid_: Function, action

**Catalog**:
Every Tool as data, the same for any file that is open. It is generated from the Tools; the docs and the MCP server read it.
_Avoid_: Tool list, manifest

**Agent**:
An AI program outside DataPier, such as Claude, that calls Tools over MCP on the dashboard a person has open. It has a connected model's rights and never more.
_Avoid_: Bot, client, assistant

**Skill**:
A capability that uses a model, plus any Tools, to do one job, such as drafting the Brief.
_Avoid_: Agent

**Chart catalog**:
The fixed set of chart types a dashboard can use. The model picks from it; DataPier does not write new chart code while you work.
_Avoid_: Chart library, templates

**Extension**:
Anything that adds to DataPier from outside the core: a Domain pack, catalog chart, Tool, Skill or Panel.
_Avoid_: Plugin, add-on

**Domain pack**:
An optional bundle of metric templates, Layouts, charts and Enrichments for one field, such as lending. The core works without any.
_Avoid_: Template pack, vertical, plugin

**Mode**:
One of the three places in the app: Brief (read the dashboard and ask about it), Build (look behind the numbers) and Explore (the dashboard, to change). It changes what is on screen, never what someone may do or how a number is calculated. Question mode and Focus mode are settings, not places. The code still calls a Mode a workspace.
_Avoid_: Workspace, persona, role, view

**Workspace**:
The team that owns Data Products: its members, their Roles, the products, listed Connections and settings. Someone who signs in without an invitation creates one. It never means Explore, Build or Brief: those are Modes.
_Avoid_: Team, tenant, account

**Role**:
What a member may do in a Workspace: Viewer, Analyst, Engineer or Owner, each with everything the one before it can do. The database checks it on every request.
_Avoid_: Persona, permission, mode

**Source**:
One table that is open beside others, before they are combined: a file, or a Registered dataset. A file that is open alone is a Source of one.
_Avoid_: Input, feed, connection

**Pipeline**:
How Gold is made, as data: its Sources, the cleaning steps of each, and the steps that add rows or look up columns. The same Pipeline always gives the same SQL.
_Avoid_: Workflow, DAG, transform, job

**Raw, Silver, Gold**:
The layers of data. Raw is a Source as it was read, Silver is one Source after its cleaning steps, and Gold is the one table a dashboard reads. The person who combines Sources makes Gold; nobody edits it.
_Avoid_: Bronze, staging, mart

**Registered dataset**:
A Raw, Silver or Gold table a Workspace keeps, with its Grain, owner and Lineage. A Viewer sees only Gold, and only once a Version with it is published: then it is **verified**.
_Avoid_: Data Product, table, asset

**Grain**:
The columns that together name one row of a table, such as an order number.
_Avoid_: Primary key, level of detail

**Lineage**:
What a dataset was made from: the names of its Sources and the kinds of steps, and never a column, a value or SQL.
_Avoid_: Provenance, history

**Data Product**:
A dashboard a Workspace publishes for others to read, with its data, definitions and Reviewed questions. It is private to the Workspace unless an Owner publishes it to the public.
_Avoid_: Report, share link, dataset

**Draft**:
A Version that hasn't been published yet. Promoting work from Explore makes one. Work that hasn't been promoted is not a Draft.
_Avoid_: Preview, proposal

**Version**:
One published state of a Data Product, numbered v1, v2 and so on. It never changes; editing it starts a Draft of the next. It names its Snapshots and the versions of the spec compiler and Domain pack it was made with, so its numbers stay the same.
_Avoid_: Revision, release, copy

**Snapshot**:
The data of a Version: a frozen, compressed file of the columns chosen in Promote, named by its SHA-256.
_Avoid_: Share link, extract, backup

**Promote**:
To send chosen columns, charts, questions and notes from Explore to the Workspace, as a Draft. It is the first time data leaves the browser for a Data Product, and only a person can do it.
_Avoid_: Publish, share, upload

**Publish**:
To verify a Draft and make it the Version readers see, under the name of the person who checked it. Never done by an Agent. **Publish to public** is a separate act, by an Owner, that lets people outside the Workspace read a Data Product.
_Avoid_: Promote, share, deploy

**Question spec**:
What a question asks and how its answer is drawn, in the same small language as a Chart spec. The compiler turns it into SQL when it runs; the SQL isn't stored. Pinned, it is a Tile with a Chart spec that remembers the question. An answer written as SQL has none, so it can't be promoted.
_Avoid_: Saved query, SQL answer

**Reviewed question**:
A Question spec an engineer has checked, with the SQL compiled from it, and published in a Version. It runs without a model, and is the only answer that says "Verified by".
_Avoid_: Saved question, FAQ

**Maker** and **Checker**:
The two parts people play on one Version: the Maker submits the Draft for review, and the Checker approves and publishes it or requests changes. They are not Roles. One person may be both, and the Sign-off then says so.
_Avoid_: Author and approver (as Roles), Admin

**Review artifact**:
What DataPier writes down about a Version for its Checker, frozen with it: the data and PII manifest, every spec with its compiled SQL, and the Pre-flight checks. It is evidence: numbers are never run from it.
_Avoid_: Compliance packet (an export that holds it), report, review (a single check)

**Pre-flight check**:
One line of a Review artifact that says pass, warn or fail: unconfirmed definitions, columns with many missing values, broken charts or stale takeaways.
_Avoid_: Check (which tests numbers against the data or the Brief)

**Sign-off**:
The record of one publication, which never changes: Maker, Checker, time, whether they checked their own work, release note, and the hashes of the Snapshot and the compiled SQL.
_Avoid_: Audit event (which holds no free text), approval

**Flag**:
Something about a Version that a person should look at, with a severity: error, warning or info. A fixed check, a person, a model or a reader's question raises it. An open error from a check or a person keeps the Version from being published; a model's never does. It holds names, counts and words, never rows.
_Avoid_: Issue, alert, comment

**Override**:
An Owner's decision to publish over an error, with a note that readers see. The Flag stays, marked as overridden.
_Avoid_: Resolve (the reason is gone), dismiss, ignore

**Data contract**:
What an Engineer says a Data Product's data has to be like, in this Version and every next one: columns and kinds, missing values, a key, rows and freshness. It holds names and limits, never a value. A break is an error Flag.
_Avoid_: Schema test, expectation suite, SLA

**Expiry date**:
The last day the published Version of a Data Product is current. From the next day on readers see it as out of date, and can still read it. Each new Version gets its own, or none.
_Avoid_: Withdrawn (readers can't open it), TTL

**Cleaning query**:
An optional `SELECT` over the file, written by an engineer, that gives the rows the Brief's view is made from (the Silver step). It keeps the file's columns. Without one, the Brief's view reads the file.
_Avoid_: Transformation, pipeline, model

**Compliance packet**:
One Version's Review artifact, definitions, Flags, Overrides and Sign-off, exported as JSON or as a page to print.
_Avoid_: Report, audit log

**Audit event**:
The record of one action in a Workspace: who did it (a person, an agent or the system), their Role then, what it was done to, and when. It is written with the action, and never changed or deleted afterwards. It holds no rows, SQL or secrets.
_Avoid_: Log entry (the Log is this browser's own list of requests), history, activity

**Block**:
Words on the grid between the charts: a heading or a text. Text takes simple Markdown.
_Avoid_: Widget, text tile

**Note**:
A Block for the person working, such as action items. It is never part of a share link or a published dashboard; "Use on dashboard" turns it into text. Promote can carry it to the engineer as context, if the person ticks it.
_Avoid_: Comment, sticky note, scratchpad

**Takeaway**:
One line that says what to remember, under a chart's title or the dashboard's. One written by a model is marked Suggested until a person accepts or edits it.
_Avoid_: Subtitle, caption, insight

**Focus mode**:
Only the charts or the conversation, with every menu and bar away. Trust labels stay.
_Avoid_: Presentation mode, full screen

## Process and review

- [Software Development Lifecycle](docs/sdlc.md): who does what, from a problem to the live app.
- [Persona-critic charter](docs/persona-critics-charter.md): how a local build of `dev` is reviewed blind before each release.
