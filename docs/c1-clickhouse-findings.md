# C1 findings: does a Live dataset work against ClickHouse?

Findings for [issue #4](https://github.com/kasivisu4/datapier/issues/4), session C1 of the [build sessions](./data-sources-sessions.md). No product code was changed; everything below was run from a scratch directory outside the repo.

Every claim is labelled:

- **Measured**: run in this session, against the setup below. The number or error text is quoted from the run.
- **Read**: taken from source code or docs, with the file and line. Not run.
- **Unverified**: believed, but neither run nor read closely. Do not build on it without checking.

## Short answer

Most of it works, and more than ADR 0001 assumed. The chart SQL that DataPier writes for DuckDB (`compile.ts` and the lending pack) runs on ClickHouse as it is: all 1,764 chart combinations returned the right numbers (measured). Views written into each query as subqueries work, nested too (measured).

What breaks is three groups of DuckDB-only SQL, not the whole of it:

1. **Tile facts** (`src/core/tileFacts.ts`): the query behind every category chart, histogram and line fails on ClickHouse in all 1,764 combinations, because of five DuckDB function names and one alias clash. Five renames and one alias rename fixed all 1,764, and the facts came out identical to DuckDB's (measured, with a hand port in the scratch harness).
2. **The readable-number SQL** (`src/core/number.ts`, `src/spec/buildSpec.ts:280`): it uses DuckDB's `format('{:.2e}')` style. It fails the average-line label on every chart that has one, which is 882 of the 1,764 combinations when run through Mosaic's real pipeline (measured). The bars and the line itself still draw; only that one text mark's query fails.
3. **SQL outside the chart matrix**: table charts (`strftime`), the pack summary (`arg_max`), `scopeSql` (`main.` prefix), the profile (`SUMMARIZE`), the SQL guard (DuckDB's parser) and a few date helpers. Listed in the table below.

Two things in ADR 0001 are wrong and should be corrected: Mosaic's faster summaries are **on** by default, not off; and "ClickHouse's read-only setting stops changes" only holds with the right user setup (`readonly=1` as a user's profile breaks Mosaic's own connector; `readonly=2` is needed). Details in sections 3 and 5.

The issue says the matrix has 156 combinations. The file `src/spec/loans.matrix.test.mjs` produces **1,764 combinations plus 2 tests that run no SQL** (1,766 vitest tests; measured: `npx vitest run src/spec/loans.matrix.test.mjs` printed `Tests 1766 passed (1766)` on DuckDB). "156" looks like an older count. All results below use 1,764.

## 1. Setup (measured)

| Item | Value |
| --- | --- |
| ClickHouse | `clickhouse/clickhouse-server:latest`, version `26.11.20.21`, container `c1-clickhouse`, HTTP port published on `127.0.0.1:8123` only |
| Data | `public/sample/loans.csv` loaded with `INSERT ... FORMAT CSVWithNames` into `default.raw` (MergeTree). `count()` = 57,282 rows, issue dates 2023-01-01 to 2025-10-12. The CSV has no empty cells, so columns are plain (`Int64`, `Float64`, `Date`, `String`), not Nullable |
| Mosaic | `github.com/uwdata/mosaic`, `main`, commit **`d8dc2ab95ba40c6c4f3f16c4605cb2854df553b2`** (2026-12-14, "feat(core): pre-aggregation for ClickHouse (#1457)"), `git describe` = `v0.35.1-43-gd8dc2ab`. Built with `pnpm build` in a scratch clone (a shallow clone pinned by SHA, not a branch) |
| DataPier | commit `30b978b` (branch `claude/chat-usage`), `@uwdata/*` 0.35.1 installed |
| Read-only | Every harness query was sent with `readonly=1` in the URL (as the default user). A user with `readonly=1` and one with `readonly=2` were also created, see section 5 |
| Cleanup | The container was stopped and removed at the end |

### Which ClickHouse support exists in Mosaic

- **Connector** (read): `packages/mosaic/core/src/connectors/clickhouse.ts` is `ClickHouseConnector`, an HTTP client. It sends `wait_end_of_query=1` and `output_format_arrow_compression_method=none` on every request (lines 79-82), then any `settings` the caller gives (line 84).
- **SQL generator** (read): `packages/mosaic/sql/src/visit/codegen/clickhouse.ts` (599 lines) is `ClickHouseCodeGenerator`. It rewrites only the SQL that Mosaic builds from its own AST nodes (casts at line 62, `regexp_matches` at 342, `contains` at 339, `arg_max` at 290, `quantile` at 257, and so on).
- **Pre-aggregation** (read): `clickhouse.ts:140-155` creates a database (`CREATE DATABASE IF NOT EXISTS`, line 146) and a table (`CREATE OR REPLACE TABLE ... ENGINE = MergeTree`, line 151), in a database named `mosaic` by default (line 43). The comment at lines 19-22 says these tables are shared between users and ignore row policies.
- **What was added when** (read, `git log`): ClickHouse support merged in `a681b82` "feat: clickhouse support (#1163)" on 2026-12-08; pre-aggregation for ClickHouse is `d8dc2ab` (#1457). The latest npm release is `@uwdata/mosaic-core` 0.35.1 (2026-11-16, `npm view`); `grep -ril clickhouse` over the installed 0.35.1 `mosaic-core` and `mosaic-sql` finds nothing (measured). So ClickHouse exists only on `main`, 43 commits past the release DataPier uses, which matches the ADR's "fixed version of main until a release includes it".
- **Raw SQL is not rewritten** (read): an expression written as `{sql: '...'}` in a spec becomes a `VerbatimNode` (`packages/mosaic/sql/src/ast/verbatim.ts`; the template tag wraps strings in it at `packages/mosaic/sql/src/functions/sql-template-tag.ts:53`; `visitVerbatim` is `dialect.ts:328`). The ClickHouse generator never sees inside it. This is why DataPier's DuckDB fragments reach ClickHouse as written.
- **Upgrade risk** (read): `707036b` "feat(core)!: make preagg the only pre-aggregation path (#1421)" is a breaking change between 0.35.1 and `main`. Whether DataPier's own code compiles against `main` was **not** tested.

## 2. The chart matrix on ClickHouse

### Method (measured)

A scratch copy of `loans.matrix.test.mjs` (kept in the scratch directory, not in `docs/`: it is about 11 KB and imports repo paths) runs the same 1,764 combinations. DuckDB is used only to build the profile and Brief, as the original test does. The queries the test makes (the chart's value per category, the average line's value, the Tile facts) go to ClickHouse instead, and each result is compared with the CSV-derived numbers in `scripts/loans-truth.mjs`. Views are written into the queries: every `FROM "loans"` becomes `FROM (<the Brief's SELECT>) AS "loans"`, exactly the approach in the sessions doc.

Because the original test's queries are not the queries Mosaic sends, a second run feeds the 240 distinct chart specs that the 1,764 combinations produce (as `buildSpec` builds them) into Mosaic `main`: `parseSpec`, `astToDOM`, `ClickHouseConnector` (subclassed only to inline the view into each outgoing query), `clickHouseCodeGenerator`, in jsdom, as Mosaic's own `clickhouse-examples.test.js` does. That run shows the real SQL Mosaic generates around DataPier's fragments.

| Run | What goes to ClickHouse | Result (measured) |
| --- | --- | --- |
| A1 | Test queries, **including Tile facts as written** | **0 of 1,764 pass.** The view, the per-category value query and the average-line query all succeed in every combination; the facts query fails in all 1,764 |
| A2 | Test queries, with facts supplied by DuckDB | **1,764 of 1,764 pass.** Values match the CSV to 6 decimals (the same `toBeCloseTo` the original uses) |
| A3 | Test queries, with a hand-ported facts query on ClickHouse | **1,764 of 1,764 pass.** The facts equal DuckDB's in all 1,764, and the specs built from them are identical |
| B | The 240 distinct built specs through Mosaic `main` | **120 pass, 120 fail**, which is **882 of 1,764 combinations failing**. All failures are one cause |

A1, A2, A3 compare numbers; B only records whether Mosaic's queries ran without error (it does not compare the values Mosaic drew). The original test's checks on axis ranges and "shown/total" read the spec and the facts, not SQL, so they are not repeated (they are DuckDB-independent when the facts match, and A3 shows they do). The harness translated one of the test's own verification queries, `strftime(x, '%Y-%m')` to `formatDateTime(x, '%Y-%m')`; that is the test's SQL, not the product's.

### Failures, by fragment

Counts are combinations of the 1,764 (measured). "First error" because ClickHouse reports one unknown function at a time.

| Chart | Combos | Runs | SQL fragment responsible | ClickHouse error |
| --- | --- | --- | --- | --- |
| `rate_by_grade`, `lent_by_state` (category) | 864 + 864 = 1,728 | A1 | Tile facts query, `tileFacts.ts:82` `contains(c, ',')` inside `FILTER (WHERE ...)` | `Code: 46. Function with name 'contains' does not exist (UNKNOWN_FUNCTION)` |
| `rate_by_month` (line) | 18 | A1 | `tileFacts.ts:107` `quantile_disc(x, 0.05)` | `Code: 46. Function with name 'quantile_disc' does not exist` |
| `int_rate_hist` (histogram) | 18 | A1 | `tileFacts.ts:98` `quantile_cont(x, 0.5)` | `Code: 46. Function with name 'quantile_cont' does not exist` |
| `int_rate_hist` | 18 | A3 (after the function port) | `tileFacts.ts:96-98` CTE `s` has columns `lo`, `hi`; the outer query has `max(hi) AS hi ... WHERE hi > lo` | `Code: 184. Aggregate function max(hi) AS hi is found in WHERE`. ClickHouse resolves `hi` in WHERE to the output alias. Renaming the CTE's columns fixed it |
| `rate_by_grade`, `lent_by_state` with values "plain" | 432 + 432 = 864 | B | The average line's label, a `text` mark whose `text` is `readableSql(...)` (`number.ts:42-45`) with `regexp_replace(format('{:,.0f}' ...))` from `buildSpec.ts:280` | `Code: 36. Not a number in curly braces at position 1 (BAD_ARGUMENTS)`. Mosaic first sends `DESC SELECT ...` for the mark, then the select; both fail |
| `rate_by_month` | 18 | B | the same label | the same |
| Everything else | 882 | B | none | passes: the bars, the zero or average rule line (`min(0) + (SELECT ...)`), the histogram (`5 + floor(("int_rate" - 5))`, `count("int_rate")`), crossfilter `$filter` |

Of the B failures, every one involves `format('{...}')`; every combination with "relative" values passes because a chart of differences has no average label (measured: 0 failing "relative" combinations, 864 failing "plain" ones, split evenly between `bar` and `point`).

Other parts of the SQL the matrix did exercise and that passed on ClickHouse (measured, in A and B): `CAST(x AS VARCHAR/DOUBLE/DATE/INTEGER)`, `regexp_matches`, `lower`, `coalesce`, `date_trunc('month', ...)`, `nullif`, `sum(x) / 1e6`, `count(*)`, `count(DISTINCT ...)`, `avg`, scalar subqueries `(SELECT ... FROM "loans")`, `FILTER (WHERE ...)`, `row_number() OVER (ORDER BY v DESC NULLS LAST)`, `min(abs(v)) FILTER`, `GROUP BY 1`, the alias-rewrite Mosaic adds to avoid a ClickHouse alias clash (`__clickhouse_alias_N`, `clickhouse.ts:380-415`).

### The rest of the lending pack (measured, not part of the matrix)

The pack's other SQL was run on ClickHouse with the view inlined, same setup:

| Pack SQL | Result |
| --- | --- |
| Brief view (`compileSelect`) | OK, 56,371 rows (the latest, partial month is left out) |
| The five Checks (`rows`, `unique_id`, `cohort_nulls`, `amounts`, `status_dpd`) | all OK |
| KPIs (4) and impact metrics (3, including `INTERVAL 6 MONTH`) | all OK |
| The two SQL examples (`GROUP BY 1 ORDER BY 3 DESC`) | OK |
| `summary(brief).sql` | **fails**: `Function with name 'arg_max' does not exist` (`lending.ts:255`) |

Results agree with DuckDB's: the default rate is 5.5809% under the default Brief, which is what the matrix's CSV truth requires.

## 3. Connection and read-only (measured)

- `readonly=1` as a URL setting on the default user refuses writes: `CREATE VIEW` returns `Code: 164 ... Cannot execute query in readonly mode (READONLY)`. `SET max_threads=1` is refused the same way. The table function `url(...)` is refused in this mode too.
- A **user whose profile is `readonly=1` cannot use Mosaic's connector at all**: it fails on the very first query with `Cannot modify 'output_format_arrow_compression_method' setting in readonly mode`. Mosaic's docs say so (read: `docs/api/core/connectors.md:82`, "use `readonly=2` instead"). A user with `readonly=2` works (measured: Arrow result returned) and `CREATE TABLE` is then refused only for lack of privilege (`Not enough privileges ... CREATE TABLE`), not by the read-only setting. So ClickHouse's read-only setting does **not** by itself stop changes for such a user; the server's grants do. The request-level `readonly=1` that DataPier would send works for a user whose profile is not read-only (measured with the default user, in the order Mosaic sends its own settings first). I did not test whether that depends on the order of URL parameters in general.
- **Pre-aggregation is on by default** (read: `PreAggregator.ts:79` `enabled = true`; `docs/api/core/coordinator.md:27`). Measured with a selection (a point clause on `addr_state`) through the coordinator: with the default, Mosaic sends one `CREATE` statement, ClickHouse refuses it, Mosaic logs `warn: Preagg failure ...` and falls back to the plain query, which returns the right rows. With `preagg: { enabled: false }` no `CREATE` is sent. So the fallback is safe but wasteful, and it is not "off by default" as ADR 0001 says. DataPier has to pass `preagg: { enabled: false }`.
- Mosaic's docs list a CORS requirement (read: same file, line 82: "Cross-origin requests with credentials or custom headers require configuring CORS preflight responses on the server"). Not tested: all measured requests came from Node, not a browser.
- `url()` is refused by `readonly=1`, but `file('/etc/passwd', 'CSV')` was **not** refused by it: the error was `DATABASE_ACCESS_DENIED ... not inside user_files` (a server path setting, measured). `SELECT * FROM system.query_log` and `system.tables` returned rows for the default user (measured). So what a Live user's SQL can read depends on ClickHouse grants and server settings, not on read-only mode.

## 4. DuckDB-only SQL against ClickHouse

"Where" is in DataPier. Status "measured" means I ran the ClickHouse form on version 26.11.20.21. Doc links are the places to confirm each rule; they were **not fetched** in this session, so the measured result is the evidence.

| DuckDB SQL | Where | On ClickHouse | Status |
| --- | --- | --- | --- |
| `format('{:.2e}', x)`, `format('{:,.0f}', x)`, `format('{:.2f}T', x)` (fmt/Python style specs) | `number.ts:43-45`; `buildSpec.ts:280` | No equivalent. `format` takes `{}` placeholders only: `Not a number in curly braces`. It has to be written with `round`, `toString`, `concat` and arithmetic on `floor(log10(abs(x)))`; a thousands separator needs a different approach. Mosaic cannot help: the text is raw SQL | measured (error). The replacement form is unverified |
| `split_part(s, 'e', n)` | `number.ts:43` | missing: `Function with name 'split_part' does not exist` | measured. A `splitByString(...)[n]` form is unverified |
| `translate(s, from, to)`, `regexp_replace(s, re, '\1')`, `regexp_extract(s, re, n)`, `regexp_matches(s, re)`, `lower`, `date_trunc('month', d)`, `quarter(d)`, `month(d)`, `bool_and`, `bool_or` | `number.ts`, `buildSpec.ts:280`, `lending.ts:85`, `quarter.ts:14-34`, `generic.ts:59` | work unchanged (all run as written) | measured |
| `strftime(d, '%Y')`, `'%Y-%m'` | `compile.ts:318-320` (table charts, `compileQuery`) | missing: `Function with name 'strftime' does not exist`. `formatDateTime(d, '%Y-%m')` returns `2023-05` | measured. Not in the chart matrix, so no table chart was run end to end |
| `contains(s, x)` | `tileFacts.ts:82,89`; `ChartEditor.tsx:640` | missing. `position(s, x) > 0` works (Mosaic maps it that way for AST nodes, `clickhouse.ts:339`) | measured (A3 used it) |
| `arg_max(a, b)`, `arg_min` | `tileFacts.ts:89`; `lending.ts:255` | missing; the error suggests `argMax` (Mosaic maps it, `clickhouse.ts:290`) | measured (absence); A3 used `argMax` |
| `quantile_cont(x, 0.5)`, `quantile_disc(x, p)` | `tileFacts.ts:90,98,107` | missing. `quantileExactInclusive(0.5)(x)` and `quantileExactLow(0.05)(x)` gave facts identical to DuckDB's on all 1,764 combinations (Mosaic maps `quantile` to `quantileExactLow`, `clickhouse.ts:257`, with a comment that it "may differ by one sorted slot on continuous data"). `median(x)` works unchanged | measured |
| `length(s)` | `tileFacts.ts:86` | counts bytes; `lengthUTF8` counts characters. `length('é')` = 2, `lengthUTF8('é')` = 1 on ClickHouse. DuckDB's `length` counts characters (not measured here). The sample is ASCII, so no difference showed | ClickHouse side measured; DuckDB side read |
| CTE column `hi` reused in `WHERE hi > lo` next to `max(hi) AS hi` | `tileFacts.ts:96-98` | ClickHouse resolves the name to the aggregate alias and refuses: `Code: 184` | measured |
| `NULL::DATE` | `lending.ts:89`; `generic.ts:59` | fails: `Cannot convert NULL to a non-nullable type`. `CAST(NULL AS Nullable(Date))` works | measured. Not exercised by the matrix (only when the data has no date column) |
| `CAST(1.7 AS INTEGER)` rounds to 2 | any `CAST(... AS INTEGER)` | truncates to 1 on ClickHouse (DuckDB 2.0 in the repo's `duckdb-wasm` returned 2). Mosaic adds `round()` for its own casts (`clickhouse.ts:62-68`) but not inside raw SQL. DataPier's own integer casts are of booleans, so no effect today | measured both sides |
| `make_date(y, m, d)`, `TRY_CAST(x AS T)` | `quarter.ts:28`, `generic.ts:48-49` | `make_date` missing, `makeDate` works; `TRY_CAST` works and returns NULL on failure | measured |
| `main.<view>` and `WITH "view" AS (SELECT * FROM main."view" ...)` | `filter.ts:113-115` (`scopeSql`) | `Database main does not exist`. A CTE of the same name over `default.raw` works | measured. The scoping would be done with the same subquery inlining |
| `SUMMARIZE raw` (`approx_unique`) | `duckdb.ts:480-489` (profile) | syntax error. `DESCRIBE raw` works | measured. The ADR already says a Live dataset has no profile |
| `json_serialize_sql` guard, DuckDB's parser | `sqlGuard.ts`, `duckdb.ts:146` | does not exist on ClickHouse (`Function ... does not exist`); DuckDB's parser cannot read ClickHouse's dialect. The deny-list names (`read_text`, `getenv`, ...) are DuckDB's | measured (absence). The session plan already drops the guard for Live |
| `CREATE OR REPLACE VIEW` | `duckdb.ts:509,518` (`applyView`, `addFilteredView`) | refused by read-only mode (measured). Subquery inlining works, including a filter view nested inside the Brief's view: 7,327 rows by both routes | measured |
| `GROUP BY ALL`, `FILTER (WHERE ...)`, `||`, `1e6`, `INTERVAL n MONTH`, `ORDER BY ... NULLS LAST`, `DESCRIBE SELECT` | `compile.ts:348`; `lending.ts`; `tileFacts.ts` | all work unchanged | measured |

### ClickHouse features Mosaic `main` has not done (read)

All from `packages/mosaic/sql/src/visit/codegen/clickhouse.ts` unless noted; each throws `... is not supported` when SQL is built from AST nodes (none of these reach DataPier's raw fragments, which are not parsed):

- Throws: `COLLATE` (line 95), `PIVOT` (123), `SAMPLE` (127), `VALUES` (139), `COLUMNS` (143), lambdas (147), named arguments, positional references, quantified operators, slices (167), subscripts (171), star `EXCLUDE`/`RENAME` (101), `LIMIT PERCENT`, `UNION ... BY NAME`, `GROUPS` window frames, positional joins, `datasketch_*`, `timezone`, aggregate argument ordering, `first`/`last` (299).
- Gallery examples marked unsupported in `dev/clickhouse/examples.mjs:1-13`: spatial data, inline data in a spec, remote data files, `PIVOT`.
- Pre-aggregation needs write access to a database (`clickhouse.ts:146,151`); "sketches" (approximate distinct and quantile in pre-aggregation) are an option, off by default (read: `docs/api/core/coordinator.md:27`). Their behaviour on ClickHouse was not tested.
- DateTime columns come back as integer seconds; use `DateTime64` (read: `docs/api/core/connectors.md:82`). DataPier's sample uses `Date`, so no test hit it. Not tested on real `DateTime` data.
- Not tested at all: Mosaic's interval brushing and `clauseInterval` against DataPier's `Date` axes, zoom, `ranked-bars`/`dot-plot` with colors and notes marks (highlight text uses `CASE WHEN ... IN (...)` with `readableSql`, so it hits the same `format` problem), Arrow decoding of ClickHouse types in a browser, and every drawing in a real browser (only jsdom with stubbed canvas).

## 5. How big is C3?

Smaller than the session plan assumed, and different in kind. Nothing needs "rewriting DataPier's SQL through Mosaic's SQL builder". The work is:

1. **The Database seam and view inlining** (as planned). Measured that inlining views as subqueries works for the Brief's view and a nested filter view, and Mosaic's own `DESC SELECT` and `GROUP BY` queries go through it with only a regex on `FROM "view"` (with the alias Mosaic adds, `AS "source"`, kept). A proper version should record views and replace table references in the AST or a tokenizer, not a regex.
2. **A dialect choice for about a dozen SQL builders**, each with a short ClickHouse form: `readableSql` and the `buildSpec.ts:280` label (the only one that is not a rename, and it affects 882 of 1,764 combinations); `factsQuery` (five names and one alias); `namedPeriod` in `compile.ts`; the pack's `summary` (`arg_max`); `quarter.ts` and `generic.ts` helpers if those packs are meant to work Live; `scopeSql`. The measured fragments that already agree on both databases need no change.
3. **Connection settings**: `readonly` per request, `preagg: { enabled: false }`, and documenting that a locked-down user must be `readonly=2` (or the admin must permit `output_format_arrow_compression_method`). This is C2 as much as C3.
4. **Moving from Mosaic 0.35.1 to the pinned `main`** (breaking `#1421`). Not tested.
5. **Fence** only what has no ClickHouse form: the SQL editor's guard (already planned), the profile, and anything that still shows a failure after 2.

I would size it as medium: a seam plus roughly a dozen small, tested SQL variants, which a matrix like the one here can verify, rather than "fix or fence each failure" across the codebase. This is a judgement from the measurements, not a measured effort. The biggest unknown is item 4, followed by whatever the browser run finds (section 4, last bullet). The scratch harness gives a ready regression test: A3 and B should both go to 1,764 of 1,764.

Two ADR claims are corrected below. Checks, KPIs and impact metrics already run on ClickHouse as written (all but the summary's `arg_max`), so the "unavailable on Live" list can be shorter than the ADR's.

## 6. Proposed corrected text for ADR 0001

Superseded: the adopted decision, a hybrid with a dialect handed back to Mosaic over time, is in [ADR 0001](./adr/0001-live-datasets-through-mosaic.md). The text first proposed is kept below for the record.

> # Live datasets use Mosaic's ClickHouse support, with DataPier's SQL written for both databases
>
> A Live dataset runs its queries in ClickHouse through Mosaic's own ClickHouse connector and code generator, taken from a fixed commit of Mosaic's main branch until a release includes them (none does as of 0.35.1). Mosaic does not rewrite the SQL fragments that DataPier puts in chart specs: they reach ClickHouse as written. So the SQL that DataPier writes for charts has to be valid in both DuckDB and ClickHouse, or have a ClickHouse form chosen by the engine's Database.
>
> We chose this to get large data working soon, rather than first rewriting profiling, Checks, Tile facts, Measures and share links to go through Mosaic's SQL builder.
>
> ## Consequences
>
> - DataPier's Brief and Filter views are created with `CREATE VIEW`, which a read-only ClickHouse refuses. On a Live dataset the engine records each view's SQL and writes it into every query as a subquery. (C1 measured that this works, nested too.)
> - Most chart SQL, including the lending pack's Brief view and Measures, runs unchanged on both databases (C1: 1,764 of 1,764 chart combinations returned the right numbers). Four pieces need a ClickHouse form: Tile facts, the readable-number text on chart labels, dates written as periods in tables, and the pack summary. Each is a small function chosen by the Database, with a test that runs the chart matrix on both databases.
> - Every query asks ClickHouse to refuse changes by sending `readonly=1`. This works for a user whose profile is not read-only. A user locked to `readonly=1` cannot use Mosaic's connector (it must change an output setting); such a user needs `readonly=2` and grants that give no write access. Trust rule 3 in the v1 scope becomes: SQL can only read loaded datasets and a Connection, and the Connection's own grants are what stop writes. DataPier does not claim more than the user's grants allow.
> - Mosaic's faster summaries (pre-aggregation) are **on** by default and need write access in a database named `mosaic`. They also ignore ClickHouse row policies. DataPier turns them off with `preagg: { enabled: false }`; left on, each selection costs a refused write and a warning before the plain query runs. A company admin may turn them on, in a separate database.
> - What a user's SQL can read on ClickHouse is decided by ClickHouse's grants and server settings, not by DataPier's parser, which cannot read ClickHouse's dialect. Read-only mode alone does not stop `system.*` tables or the `file()` function inside the server's allowed folder.
> - Features that do not work on a Live dataset (profiling, anything still failing after the above) are shown as unavailable, with the reason, and offer to copy the current rows into the browser as a Loaded dataset.
> - Each Tool states which databases it works with, and the Catalog shows it.
> - Rewriting DataPier's SQL through Mosaic's SQL builder, so one description works for both databases, is the expected next step. It would replace this decision, not change it.

## Appendix: how to repeat this

The harness is in the session scratchpad, which a reboot can clear: `/private/tmp/claude-501/s/036416361098/scratchpad/c1/`.

- `harness/clickhouse.matrix.test.mjs`: the matrix copy. Run from the repo root with `FACTS=ch|chport|duck npx vitest run --config <scratch>/harness/vitest.config.mjs`. `FACTS=ch` is run A1, `chport` is A3, `duck` is A2. It writes `results-*.json`, `specs.json` source data and `viewsql.txt`.
- `mosaic/packages/vgplot/spec/test/datapier-ch.test.js`: run B, in the scratch Mosaic clone: `cd packages/vgplot/spec && npx vitest run --config vitest.datapier.config.ts`. Output `harness/mosaic-inline.json`.
- `harness/packsql.test.mjs`: the rest of the lending pack. `harness/conn.mjs` and `harness/preagg.mjs`: the read-only and pre-aggregation checks, run with plain `node`.
- ClickHouse: `docker run -d --name c1-clickhouse -p 127.0.0.1:8123:8123 clickhouse/clickhouse-server:latest`, then create `default.raw` with the column types in section 1 and load the CSV over HTTP.
