# Live datasets use Mosaic's ClickHouse support as it is

A Live dataset runs its queries in ClickHouse through Mosaic's own ClickHouse connector, and DataPier does not rewrite its own SQL, which is written for DuckDB, to work there too. So a Live dataset offers only what works through Mosaic: charts, cross-filters, zoom, the dashboard Filter and a read-only SQL editor. Every other feature is shown as unavailable, with the reason, and offers to copy the current rows into the browser as a Loaded dataset, where everything works.

We chose this to get large data working soon, at a fixed version of Mosaic's main branch until a release includes ClickHouse, rather than first rewriting profiling, Checks, Tile facts, Measures and share links to work on two databases.

## Consequences

- Not free: DataPier creates its Brief and Filter views with `CREATE VIEW`, which a read-only ClickHouse refuses, and its chart specs carry DuckDB SQL. Views are written into each query instead, and session C1 in the [build sessions](../data-sources-sessions.md) measures what else breaks.

- Every query asks ClickHouse to refuse changes. Trust rule 3 in the v1 scope becomes: SQL can only read loaded datasets and a Connection, and never changes either.
- Mosaic's faster summaries stay off by default: they need write access and ignore ClickHouse row policies. A company admin may turn them on, in a separate database.
- Each Tool states which databases it works with, and the Catalog shows it.
- Rewriting DataPier's SQL through Mosaic's SQL builder, so more works live, is the expected next step. It would replace this decision, not change it.
