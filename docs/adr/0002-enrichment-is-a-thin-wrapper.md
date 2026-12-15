# Enrichment is a thin wrapper around existing model runners

An Enrichment is only a task, an input column, a model at a fixed version and some options. It hands the column to an existing runner, Transformers.js in the browser by default or Hugging Face's servers after the person agrees, and gets back an answer column and a confidence column. DataPier owns no ML code: no training, tuning or data preparation, and a Domain pack adds only settings, such as a bank's complaint categories, never code.

We chose this because machine learning is endless and DataPier's value is in showing what can be trusted, not in modelling. A new task is added only when an existing runner already supports it. What DataPier does own is the trust around the column: it records the model and version, counts as assumed until a person checks about 20 rows against it, and every chart that uses it says how well it agreed.

## Considered options

- Training a model to predict one column from the others: left for later, as a separate feature.
- Writing Enrichment results back to ClickHouse: later. On a Live dataset an Enrichment runs on a copied sample.
