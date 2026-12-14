# Prompts without a model

Common changes ("top 10", "vs average", "as dots") work by typing them, with no model connected. `@"Chart title"` says which chart.

## Sub-features

- `prompt-top`: limit the categories. `prompt-relative`: show differences from the average.

## How to get to it (user POV)

- Type in the prompt box at the bottom of the dashboard and choose `Send`.

## Driving it with drive.mjs

Preconditions: the baseline.

- **Top 10.** Run `drive.mjs steps 'prompt @"Amount lent by state" top 10' "see The 10 largest of 20 categories." "shot top-10" "click Undo" "gone The 10 largest"`. Every step prints `ok`.
- **Vs average.** Run `drive.mjs steps 'prompt @"Default rate by grade" vs average' "see Zero is the overall value · 5.58" "shot vs-average"`. The picture shows bars on both sides of zero.

## Gotchas

- Without `@` or a selected chart, a prompt that fits several charts asks which one you mean.
- These runs have no model, so a prompt outside the fixed rules can't be verified here.
