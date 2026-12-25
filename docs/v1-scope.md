# V1 scope

What the first version commits to. Terms are defined in [CONTEXT.md](../CONTEXT.md); the order of priority is set by the [pillars](./pillars.md).

## How it works

- **Brief.** The only editable source of truth. The Mosaic spec is generated from it, and every field has a Field status: open, assumed or confirmed. Edits to the spec are never copied back into the Brief, because a wrong sync could make a chart appear to use a confirmed definition when it does not. The cost is some freedom for power users: an exported and edited spec is no longer covered by the Brief, and hand-written SQL can only be pinned as a SQL tile.
- **Questions.** Hybrid is the default Question mode, asking 3–5 questions at most, all about fields that affect numbers. Users can switch to Auto or Grill. Reviewing the Brief can be skipped.
- **Definitions.** Saved with the dataset, editable and exportable.
- **Prompts.** Every action in the app is a Tool, and one prompt box lets the model call any of them except the few only a person may use, such as confirming a field. Question mode decides what a model's changes do: Grill proposes everything, Hybrid applies presentation changes and proposes meaning changes, Auto applies both but keeps meaning changes assumed. Everything can be undone. A question becomes a Temporary answer, shown as a temporary Tile that can be pinned. Before each model call, the Tools likely to matter are found in the browser and only their schemas are sent; the model can search for more. Every step has a measured token budget, so prompts stay small for local models however many Tools there are. See [architecture](./architecture.md#changing-anything-with-a-prompt).
- **Tile suggestions.** After a build, Tools (no model) check each Tile for readability, such as too many categories, multi-value columns or skewed values, and offer a fix that can be applied or dismissed. In Auto, presentation fixes are applied and described in one note, and one Undo reverts them.
- **SQL.** Users can write their own. Pinned results become SQL tiles, marked as outside the Brief.
- **Workspaces** (they replaced Personas). Brief, Build and Explore show the same data in three ways. They never restrict users or change calculations.
- **Charts.** The model works from the Mosaic spec and the Chart catalog.

## Trust rules

1. Where possible, questions are ranked by how much each interpretation changes the result.
2. Only a user action confirms a field, in every Question mode; a model's change to the Brief stays assumed until then. Every value records its source and evidence. Confirmed fields are rechecked when the data changes. Important assumptions appear on charts and exports.
3. SQL from users or models can only read loaded datasets: no access to other files, the network, or changes to source data. This does not restrict trusted extension code.
4. Profiling, Checks and result comparisons are Tools, with no model. Fixed rules decide the next step.
5. Unfinished Checks are labelled unchecked, and failures are shown. SQL tiles show which filters do not apply to them.

## Technical choices

- TypeScript throughout.
- CSV, JSON or Parquet files up to about 1 GB, from the computer or a public link, in local DuckDB.
- Models through an OpenAI-compatible connection, such as LM Studio or Ollama, targeting 7–14B models on a 16 GB laptop. These models draft the Brief, generate the Mosaic spec and write analysis SQL.
- Cloud models see only column names and types unless the user opts in to more. Every connection follows the user's local-or-cloud trust rule.
- Domain-neutral core, with lending as the first Domain pack.
- All five Extension types: Domain packs, catalog charts, Tools, Skills and Panels. Extension interfaces stay experimental until 1.0. A Domain pack containing only Definitions and settings cannot run code.
- Tests with known results, including ambiguous questions, scored for each supported model.

## Speed targets (10 million rows)

| Action | Target |
| --- | --- |
| Filtering, after any initial index build | under 100 ms |
| Follow-up change | under 2 s |
| First chart | under 5 s |
| Full dashboard | under 15 s |

## First milestone

One complete lending flow, with a small test set:

load a file → profile it → draft the Brief → build a linked dashboard → offer targeted questions → run basic Checks

## Later

- Unprompted analysis suggestions from a model. (Tile suggestions from Tools are in v1.)
- A separate exploration workspace. V1 starts with preset Layouts.
- Hugging Face datasets, ClickHouse and Enrichment: see the [plan](./data-sources-plan.md).
