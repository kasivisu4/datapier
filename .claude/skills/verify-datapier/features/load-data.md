# Load data

## Sub-features

- A file from the computer: CSV, TSV, JSON, JSON Lines or Parquet.
- A link to a file. Links from known services (GitHub, Google Sheets, S3…) are turned into the file's own address.
- A Hugging Face dataset from its page: pick a part when it has several, and how many rows to load (1 million by default). Only those rows are downloaded, and the header says "First N of M rows" when they are not all of them.
- The sample, and three example datasets from Hugging Face inside the Link card.
- Refusals that say what is wrong: a web page, a missing file, a folder, a damaged file, a website that lets no other site read it.

## How to get to it (user POV)

Explore, before any data is open: **Your data** has a card for a File, a Link and Your own ClickHouse. Click File, or drop one anywhere on the page. Click Link, paste into "Link to a data file" and press Open link. With data open, "Open other data…" in the settings menu leads there, and any workspace in the menu leads back.

`drive.mjs steps --empty "see Only you can see it" "label Link" "see Which links work?" "label Your own ClickHouse" "see What the admin must allow" "click Cancel" "see No data at hand?"` starts there, without the sample.

## Driving it with drive.mjs

```bash
node .claude/skills/verify-datapier/drive.mjs files
```

It loads every kind in both engines, so `--single-thread` is not needed. `fake-web.mjs` serves the linked files from this machine. It passes when column types, ranges and row counts in Schema match the file, the charts show the right total and months, each refusal uses its own words, and nothing outside this machine was contacted.

The expected types of `fixtures/types.parquet` come from the DuckDB command line, not the app: `duckdb -c "DESCRIBE SELECT * FROM '<file>'"`. Times with a time zone are the one difference: the app stores them as UTC.

**Years as numbers.** A `year` column of whole numbers is the date, never the number to add up, and rates are averaged:

```bash
node .claude/skills/verify-datapier/drive.mjs steps --file .claude/skills/verify-datapier/fixtures/countries.csv "see Average lifeExp by year" "gone Distribution of year"
```

`countries.csv` is made up: 16 countries, every five years from 1952 to 2007.

**Hugging Face datasets.** This one goes to the real Hugging Face, so it needs the internet:

```bash
node .claude/skills/verify-datapier/drive.mjs datasets
```

It opens the census example in one click, picks the test part of California housing, loads the first 50,000 of 16,558,052 complaints, checks that a gated dataset is refused in words, and has an agent open a part by name over MCP. Row counts are read from the Profile panel's title. It passes with `--single-thread` too.

## Gotchas

- The threaded engine can't load DuckDB extensions, so Parquet and JSON go through a second, temporary engine. A file that opens in one engine proves nothing about the other.
- The top tabs are there while a file loads, but disabled. Wait until one is enabled, not until it exists.
- Real services are not covered by `files`, since it never leaves this machine; `datasets` is the one journey that does. `src/core/dataLink.test.ts` checks how their links are rewritten. After changing one, try a real public link by hand.
- Files near the 2.5 GB unpacked limit are not covered either.
- A CSV file can change far down: `late.csv` has its first quote, decimal and word only after 75,000 rows. Keep such a row past line 20,481, or DuckDB's own first look sees it and the check proves nothing.
- The first rows of a dataset are not a sample: the complaints come newest first, so 50,000 rows cover only the last months. The header says "First", not "Sample".
- A reload turns agent access off, so `datasets` lets its agent open data from the start page as it is, without reloading.
