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
| Exact quantile | `quantileContSql`, `quantileDiscSql` | `tileFacts.ts` | `quantile_cont`, `quantile_disc` | `quantileExactInclusive(p)(x)`, `quantileExactLow(p)(x)` | Maps `quantile` to `quantileExactLow`, which "may differ by one sorted slot" (`clickhouse.ts:257`) | When Mosaic has an exact continuous quantile on ClickHouse |
| Readable number | `readableSql`, `chartNumberSql` | `buildSpec.ts` (chart labels) | `format('{:.2e}')`, `format('{:,.0f}')`, `split_part` | `toDecimalString`, `log10`, `translateUTF8`, thousands by reversing the digits | None | When Mosaic has number formatting. It stays SQL because the label is computed in the chart's own query; moving it to JavaScript (rule 4) means passing the overall value into the spec |
| Period label | `dateTextSql` | `compile.ts` (`namedPeriod`) | `strftime(d, '%Y-%m')` | `formatDateTime(d, '%Y-%m')` | Not checked | When Mosaic translates `strftime` |
| Empty date | `nullDateSql` | `lending.ts`, `generic.ts` | `NULL::DATE` | `CAST(NULL AS Nullable(Date))` | Translates casts for builder SQL (`clickhouse.ts:62`) | When written with the builder |
| Make a date | `makeDateSql` | `quarter.ts`, `generic.ts` | `make_date(y, m, d)` | `makeDate(y, m, d)` | Not checked | When Mosaic translates it |
| Text length | `textLengthSql` | `tileFacts.ts` | `length(s)` (characters) | `lengthUTF8(s)` | Not checked | When Mosaic translates it |
| Integer cast | none | any `CAST(… AS INTEGER)` of a decimal | rounds | truncates | Adds `round()` for builder casts (`clickhouse.ts:62-68`) | Today DataPier casts only booleans; write new ones with the builder |

Not dialect entries, but fixed or fenced:

- **The histogram facts alias** (`tileFacts.ts`): the CTE's columns are `s_lo`/`s_hi`, apart from the result's `lo`/`hi`. Fixed; the same SQL works on both databases.
- **Views** (`applyView`, `addFilteredView`, `scopeSql`): on a Live dataset each view's SQL is recorded and written into every query as a subquery, never created. C1 measured that this works, nested too.
- **The profile** (`SUMMARIZE`) and **the SQL guard** (DuckDB's parser): fenced on a Live dataset. A Live dataset gets column names and types from `DESCRIBE`, and ClickHouse's grants decide what a user's SQL can read.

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
- **Tools:** each Tool states which databases it works with, and the Catalog shows it.
