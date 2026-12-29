# Several sources become one Gold table, and a workspace keeps a registry of datasets

Status: accepted, 28 December 2026. Phase 1 is built: the registry, several sources open at once, and combining them by hand.

A question often needs more than one file: three yearly exports, or sales and the branches they were made in. Until now DataPier opened one file at a time. The plan had put joins off to its last phase, and ruled out pipelines of several steps. Kasi overturned both on 28 December 2026 ([decisions 5 and 11](../mvp-1-plan.md#5-what-is-silver)), and approved keeping source files in private storage for the people who make drafts.

## The decision

- **Raw, Silver and Gold are layers of the data, not places in the app.** Raw is a source as it was read. Silver is one source, cleaned. Gold is the one table a dashboard reads.
- **A `Pipeline` (`core/pipeline.ts`) says how Gold is made:** its sources, the cleaning steps of each, and the steps that put them together. It is data with a strict schema, compiled to SQL with `@uwdata/mosaic-sql`. The same pipeline always gives the same SQL.
- **Gold lands in the table `raw`,** where a single file's rows go. Domain packs, charts, Promote, Brief and published versions don't know the difference, and a Data Product's metadata stays at version 1.
- **The registry lists a workspace's datasets.** The database holds names, layers, grain, dates, owners and lineage. Rows stay in files.
- **There is no fourth mode.** The registry is a tab of Build, and Explore picks from it.

## Rules

### Combining

1. **Two ways only:** add rows (`UNION ALL`, columns matched by name) and look up columns (`LEFT JOIN`, declared many-to-one or one-to-one).
2. **A lookup never changes the number of rows.** A key that is there twice in the table looked up is refused, with how many keys and how many rows it would add. This is stricter than a share of the rows: one repeated key already makes a total wrong.
3. **A source of which only the first rows are open can't be combined.** Rows would be missing without a sign of it.
4. **Each step counts what went in, what came out, and what is worth a look:** keys without a match, values that didn't convert, columns not every source has.
5. **Gold is built beside what is open** and takes its place only when it is complete. A refusal changes nothing on the dashboard.
6. **SQL someone types is a step like the others.** It goes through the same guard, reads only the rows of the step before it, and gives back the same columns.
7. **Each Gold column says which source columns it was made of,** so one that may say who someone is stays marked after a rename or a lookup.

### After combining

- **Two steps work on the combined table,** and come after every union and lookup: keep some rows by a column of any source, and trim (choose the output columns, take white space off the ends of text). They are offered as Tools, with no controls yet.
- **A source says which registered dataset it is** (`datasetId`). After a reload, one whose copy wasn't kept is read from the workspace by that id alone. Nothing stands in for a dataset that is gone.

### Who sees what

8. **A Viewer never gets a raw or Silver file,** nor hears that there is one. They see Gold alone, and only when it is the data of a published version. Row-level security and the storage rules both check it (`supabase/migrations/20261228230000_datasets_registry.sql`).
9. **Raw and Silver files are for their owner, and for Engineers and Owners:** the people who may read that person's drafts.
10. **`verified` is worked out by the database,** from what is published. Nobody can set it.
11. **Lineage holds only names and kinds of steps,** because readers see it with verified Gold. The names of the files that were combined are therefore visible to them. Columns, values, addresses and SQL are in the pipeline, which only people who may read the draft get.
12. **An address in a pipeline never holds a password or a key.** One with a query string, a fragment or a sign-in is refused.
13. **Only a person uploads a source,** after seeing its columns, which ones may say who someone is, and who can open it. Each time is in the audit log.

## Considered options

- **A Silver layer in the metadata of a Data Product.** Rejected: readers get that metadata, and its format would have to change for every published version.
- **Let the charts read several tables.** Rejected: every Domain pack, chart and question would have to say which. One Gold table keeps one path from spec to number.
- **Write the joins in SQL.** It works today in the cleaning query, but a wrong join is found only by someone who reads it. Declared steps can be checked and counted.
- **A fourth mode for data.** Rejected: looking after datasets is part of standing behind the numbers, which is Build.

## Consequences

- With several sources open, their rows are held twice: once each, and once combined. One file alone is held once, as before.
- Refresh reads a single file or query. The next version of a combined product starts from a new file that has the Gold columns, or from combining again in Explore.
- Combining isn't offered on a Live dataset, since its rows aren't in the browser.

## Later phases

2. Recognize a source that was seen before, by the shape of its columns.
3. An agent drafts the pipeline from a question, and a person approves it.
4. Read the sources again from where they came, and rebuild Gold.
