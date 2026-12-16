# Live datasets: Mosaic writes the chart queries, DataPier writes its own SQL for both databases

A Live dataset runs its queries in ClickHouse through Mosaic's own ClickHouse connector and code generator. Mosaic builds the query around each chart (the marks, aggregates, bins and cross-filters) and translates that part to ClickHouse itself. It does **not** translate the SQL fragments DataPier writes as text (`{ sql: '…' }` in chart specs, Tile facts, pack SQL): they reach ClickHouse as written. Those fragments go through a small **dialect** in DataPier, with a DuckDB form and a ClickHouse form for each one that differs.

This is a hybrid, chosen on purpose and meant to shrink. Mosaic's ClickHouse support was merged on 2026-12-08, is not in a release yet and still refuses some SQL, so it can't carry all of DataPier's SQL today. As Mosaic covers more, each dialect entry is handed back to Mosaic and deleted; see [Handing SQL back to Mosaic](#handing-sql-back-to-mosaic). The end state is no dialect in DataPier at all.

The evidence is in the [C1 findings](../c1-clickhouse-findings.md) (issue #4): 1,764 chart combinations run against ClickHouse 26.11 with Mosaic `main` at `d8dc2ab`.

## Considered options

- **Mosaic as the only SQL generator**: rewrite every fragment with Mosaic's SQL builder. Rejected for now. It is a large rewrite of SQL that already works on both databases. It would also leave the worst failure in place: the readable-number label, which breaks 882 of the 1,764 combinations, has no equivalent in Mosaic.
- **DataPier writes all SQL itself**: Rejected. Mosaic's chart queries already run on ClickHouse (C1 run B), and rewriting them would duplicate Mosaic's work.
- **Hybrid** (chosen): Mosaic owns the chart queries, and DataPier owns only the fragments it writes as text, about a dozen of them. That list is checked against Mosaic each time Mosaic is upgraded.

## Rules for DataPier's SQL

1. **Prefer SQL that is the same on both databases.** C1 measured that most of it already is: `CAST`, `date_trunc`, `regexp_matches`, `FILTER (WHERE …)`, window functions, `GROUP BY ALL`, `INTERVAL`, scalar subqueries and more ([findings §4](../c1-clickhouse-findings.md#4-duckdb-only-sql-against-clickhouse)).
2. **Otherwise, use Mosaic's SQL builder** if Mosaic translates that function to ClickHouse (check `packages/mosaic/sql/src/visit/codegen/clickhouse.ts` at the pinned commit).
3. **Otherwise, use the dialect.** Each entry has one function, with a DuckDB form and a ClickHouse form. It carries a comment naming what Mosaic would need to replace it, and is listed in the table below.
4. **Text formatting belongs in JavaScript, not SQL,** wherever the value is already known in the browser. It is the part least alike between the two databases.
5. **The chart matrix runs on both databases.** `loans.matrix.test.mjs` passes 1,764 of 1,764 against DuckDB and against ClickHouse in Docker. A new fragment that fails on ClickHouse fails the test, not a person's dashboard.

## The dialect today

The dialect is `src/core/dialect.ts`: one function per row, each with its DuckDB and ClickHouse form. `setDialect` picks the form for the open dataset. `dialect.data.test.mjs` runs every function on DuckDB, and on ClickHouse when `CLICKHOUSE_URL` is set, and checks both give the same answer. "Mosaic today" is the pinned commit `d8dc2ab`.

| Fragment | Function | Used in | DuckDB | ClickHouse | Mosaic today | Hand back when |
| --- | --- | --- | --- | --- | --- | --- |
| Contains | `containsSql` | `tileFacts.ts`, `ChartEditor.tsx` | `contains(s, x)` | `position(s, x) > 0` | Translates it for builder SQL (`clickhouse.ts:339`) | When builder SQL can be sent outside the coordinator |
| Value at max, at min | `argMaxSql`, `argMinSql` | `tileFacts.ts`, `lending.ts` summary | `arg_max(a, b)` | `argMax(a, b)` | Translates it (`clickhouse.ts:290`) | Same as above |
| Exact quantile, median | `quantileContSql`, `quantileDiscSql` | `tileFacts.ts`, `compile.ts` (the `median` aggregate) | `quantile_cont`, `quantile_disc` | `quantileExactInclusive(p)(toFloat64(x))`; the value at place floor((n − 1) × p) of `arraySort(groupArray(x))`, the one DuckDB picks. ClickHouse's `median` is approximate | Maps `quantile` to `quantileExactLow`, which "may differ by one sorted slot" (`clickhouse.ts:257`) | When Mosaic has an exact continuous quantile on ClickHouse |
| Readable number | `readableSql`, `chartNumberSql`, `roundedTextSql` | `buildSpec.ts` (chart labels) | `format('{:.2e}')`, `format('{:,.2f}')`, `split_part`, `CAST(round(x, 2) AS VARCHAR)` | `printf`, which rounds as `format` does; `translateUTF8`; thousands by reversing the digits; rounding half away from zero by hand, and "12.0" for a whole float | None | When Mosaic has number formatting. It stays SQL because the label is computed in the chart's own query; moving it to JavaScript (rule 4) means passing the overall value into the spec |
| Period label | `dateTextSql` | `compile.ts` (`namedPeriod`) | `strftime(d, '%Y-%m')` | `formatDateTime(d, '%Y-%m')` | Not checked | When Mosaic translates `strftime` |
| Empty date | `nullDateSql` | `lending.ts`, `generic.ts` | `NULL::DATE` | `CAST(NULL AS Nullable(Date32))` | Translates casts for builder SQL (`clickhouse.ts:62`) | When written with the builder |
| Make a date | `makeDateSql` | `quarter.ts`, `generic.ts` | `make_date(y, m, d)` | `makeDate32(y, m, d)` | Not checked | When Mosaic translates it |
| A date, start of a period | `dateCastSql`, `truncSql` | `lending.ts`, `generic.ts`, `filter.ts`, `compile.ts` | `CAST(x AS DATE)`, `date_trunc` | `Date32` (ClickHouse's `Date` holds only 1970 to 2149, and wraps the rest), `toDate32(date_trunc(…))` (`date_trunc('day')` gives a DateTime, which charts read as a number) | Not checked | When Mosaic's date functions cover DataPier's |
| Text value | `textSql` | `filter.ts`, `buildSpec.ts`, `tileFacts.ts`, `engine/duckdb.ts`, the Tools | `'it''s'` | backslashes doubled too: ClickHouse reads `\t` in `'C:\temp'` as a tab | Escapes its own literals | When DataPier's filters are written with the builder |
| Text length | `textLengthSql` | `tileFacts.ts` | `length(s)` (characters) | `lengthUTF8(s)` | Not checked | When Mosaic translates it |
| Integer cast | none | any `CAST(… AS INTEGER)` of a decimal | rounds | truncates | Adds `round()` for builder casts (`clickhouse.ts:62-68`) | Today DataPier casts only booleans; write new ones with the builder |

Not dialect entries, but fixed or fenced:

- **The histogram facts alias** (`tileFacts.ts`): the CTE's columns are `s_lo`/`s_hi`, apart from the result's `lo`/`hi`. Fixed; the same SQL works on both databases.
- **Views** (`applyView`, `addFilteredView`, `scopeSql`): on a Live dataset each view's SQL is recorded, never created. Every query runs under a `WITH` that defines `raw` (the dataset's own query) and each view (`withViews` in `src/core/live.ts`). C3's review showed that rewriting each `FROM` misses views named in backticks, in a comma join, after a comment with an apostrophe, or in the query's own `WITH`, and that a missed view silently reads a server table of the same name. Under a `WITH`, ClickHouse resolves every one of those to the view. `main.name` is always the view (`scopeSql`). The dataset's own query is sent as ClickHouse writes it back with every table's database named (`EXPLAIN SYNTAX run_query_tree_passes = 1`), so `SELECT * FROM loans` reads `default.loans`, not the `loans` view defined beside it; if that form gives other columns, the query is sent as written.
- **NULL through a cast**: ClickHouse's `CAST(x AS T)` throws on NULL where DuckDB's gives NULL, and the setting that changes this (`cast_keep_nullable`) is refused for a `readonly=1` user. So every `CAST` in DataPier's views and in each Live query is sent as `CAST(x AS Nullable(T))` (`nullableCasts`). The dataset's own query is sent as written.
- **Columns** arrive as the copy sends them: the dataset's query is wrapped in `copyColumn` per column, so an Enum is its text, an Int128 is text, and a `DateTime` is a `DateTime64`, on Live and Loaded alike.
- **The profile**: `SUMMARIZE` doesn't exist on ClickHouse, so a Live dataset's profile is one aggregate query (`liveProfileSql`: nulls, `uniq`, min, max, average as a float per column), the commonest values of columns with 60 or fewer, and one query per date column for quarterly dates, as the Loaded profile asks. ClickHouse's types are named as DuckDB's (`liveType`), so packs and charts treat columns alike.
- **Selections** become SQL in the open dataset's form (`predicateSql`): Mosaic's own text is DuckDB's (`epoch_ms`). The spec editor's coordinator gets ClickHouse's code generator on a Live dataset (`chartCodegen`).
- **The SQL guard** (DuckDB's parser) can't read ClickHouse's SQL. On a Live dataset the text pre-check still runs; then SQL that calls a table function reaching past the server (`url`, `s3`, `remote`, `file`, `mysql`, `executable` and the rest of `system.table_functions` but a few harmless ones) is blocked (`outsideCalls`), because a `readonly=2` user may call them and send rows elsewhere. The rest goes to ClickHouse as written, read-only, and its grants decide what it can read. The model's prompts name ClickHouse as the database.

## Handing SQL back to Mosaic

Follow this each time DataPier moves to a newer Mosaic, and when a Mosaic release first includes ClickHouse.

1. Read what changed in `packages/mosaic/sql/src/visit/codegen/clickhouse.ts` and `packages/mosaic/core/src/connectors/clickhouse.ts` since the pinned commit, and the release notes.
2. For each row of the table above, check whether Mosaic now covers it. If it does:
   - Write the fragment with Mosaic's SQL builder instead of text.
   - Delete both dialect forms.
   - Run the chart matrix on both databases: 1,764 of 1,764 on each.
   - Remove the row from the table, in the same commit.
3. Check the settings below still hold, in particular pre-aggregation and read-only.
4. Update the pinned commit (or release) in this file.
5. When the table is empty, the dialect is deleted, and this ADR is replaced by "Mosaic writes all of DataPier's SQL".

Do not add a dialect entry for something Mosaic already translates.

## Consequences

- **Mosaic version:** DataPier uses a fixed commit of Mosaic's main branch, `d8dc2ab`, until a release includes ClickHouse; none does as of 0.35.1. The packed packages are in `vendor/mosaic-d8dc2ab/`, made by `scripts/vendor-mosaic.sh`, and `pnpm-workspace.yaml` points every `@uwdata/mosaic-*` and `@uwdata/vgplot` dependency at them, with one DuckDB-Wasm for both. When a release includes ClickHouse, delete the folder and the overrides and depend on the release. The move from 0.35.1 (with breaking change `#1421`) needed no code change: the type check, every test and the sample dashboard's cross-filters passed as they were.
- **Pre-aggregation:** Mosaic's faster summaries are **on** by default. They need write access, in a database named `mosaic`, and ignore ClickHouse row policies. DataPier passes `preagg: { enabled: false }`. Left on, each selection costs a refused write and a warning before the plain query runs. A company admin may turn them on, in a separate database.
- **Read-only:** every query from a user who may write sends `readonly=1`, after any other setting, because once it applies no later setting is allowed. A user who is read-only already gets nothing: ClickHouse refuses to change `readonly` for a `readonly=2` user, even to 1 (measured in C2). DataPier asks `getSetting('readonly')` when it connects to know which. A user whose own profile is `readonly=1` can't use Mosaic's connector or DataPier's copy, because both change an output setting; that user needs `readonly=2` and grants with no write access. Read-only mode alone does not stop `system.*` tables or `file()` inside the server's allowed folder. Trust rule 3 in the v1 scope becomes: SQL can only read loaded datasets and a Connection, and the Connection's grants are what stop writes. DataPier claims no more than those grants allow.
- **What works Live:** Checks, KPIs and impact metrics in the lending pack already run on ClickHouse as written. What still doesn't work Live (the profile, anything failing after the dialect) is shown as unavailable, with the reason, and offers to copy the current rows into the browser as a Loaded dataset.
- **Tools:** every Tool works on a Live dataset as of C3, because each one reads through `query` or `guardedQuery`, which send Live SQL to ClickHouse. Sharing is not a Tool; its button is disabled on a Live dataset, and the **● Live** badge offers to copy the rows into the browser. When a Tool first needs DuckDB, give Tools a `works` field and grey it out with that offer.
- **How it is wired:** `useLive` and `useLoaded` in `engine/duckdb.ts` are the Database seam. Live charts get a Mosaic coordinator of their own, with `clickHouseCodeGenerator` and pre-aggregation off; the DuckDB one is kept and restored. A selection is cleared when the coordinator changes, because it belongs to the charts that made it.
- **Tested on both:** `loans.matrix.test.mjs` runs all 1,766 cases on DuckDB, and again on ClickHouse when `CLICKHOUSE_URL` is set, with its own copy of the loans in `datapier_test`. It also runs the SQL of every text a chart prints. 3,532 of 3,532 pass against ClickHouse 26.11.
