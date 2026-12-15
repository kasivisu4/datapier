# Plan: Hugging Face datasets, ClickHouse and Enrichment

Agreed design, built in this order; the [build sessions](./data-sources-sessions.md) split it into steps. Terms are defined in [CONTEXT.md](../CONTEXT.md); the two hard-to-reverse choices are in [ADR 0001](./adr/0001-live-datasets-through-mosaic.md) and [ADR 0002](./adr/0002-enrichment-is-a-thin-wrapper.md).

## 1. Hugging Face datasets

- Paste a dataset's page (`huggingface.co/datasets/owner/name`), pick which part (configuration and split) to load, and open it. Single-file `hf://` links already work.
- Public datasets only.
- At most 1 million rows by default; the person can change it. The dashboard says when it shows only the first rows ("first 1,000,000 of 40M rows").
- A few ready-made example datasets on the start screen, so a first dashboard takes under a minute.

## 2. ClickHouse

- A **Connection**: a ClickHouse address, user and password. The password is kept until the tab closes, or remembered on this computer if the person asks (off by default). The ClickHouse server has to allow requests from DataPier's site.
- A **Live dataset** uses Mosaic's ClickHouse connector, pinned to a version of Mosaic's main branch until a release includes it. Charts, cross-filters, zoom, the dashboard Filter and a read-only SQL editor work. Everything else is greyed out with the reason, and offers "Copy these rows into the browser to use this", which loads the current filtered rows, up to the row cap, as a Loaded dataset.
- The dashboard always shows **Live** or **Loaded**, with the row count.
- Every query asks ClickHouse to refuse changes. Mosaic's faster summaries stay off unless a company admin turns them on.
- A ClickHouse query can also be copied straight into the browser as a Loaded dataset.
- Share links either copy the data, with a warning that it is uploaded, or open the live dashboard, where the person receiving it signs in to ClickHouse themselves.
- An outside AI assistant can open a Live dataset only on a Connection the person has already signed in to; it never sees the password.
- Without profiling, the AI only gets column names and types for a Live dataset.

## 3. Enrichment

- A task, an input column, a model at a fixed version and options; it adds an answer column and a confidence column. First tasks: sort text into categories (the categories are the options) and find personal data.
- Runs in the browser with Transformers.js by default, or on Hugging Face's servers after the person agrees.
- A short list of tested models by default; a company can supply its own list. The person sees each model's licence.
- Saved with the dataset, like a Definition. The column is marked "from a model" and stays assumed until its Check: a person labels about 20 rows and sees how often the model agreed.
- Every chart that uses the column says so, such as "Categories from a model, 18 of 20 agreed with a person" or "from a model, not checked yet", in share links and exports too. Sharing is not blocked.
- The AI may propose an Enrichment; only a person starts it, after seeing the model, its download size, licence and row count.
- On a Live dataset it runs on a copied sample, and says so.
- The lending pack adds bank presets: complaint and ticket categories first, transaction categories and clean merchant names next.

## Later

- Searching Hugging Face from the start screen, and private or gated datasets with the person's own token.
- Rewriting DataPier's own SQL so more works on Live datasets.
- Writing Enrichment results back to ClickHouse.
- An "unusual transaction" score, and training a model to predict one column from the others.
