# Chart options

Each chart has a menu that changes how it is drawn, never what the data says. Every combination must draw correctly, or not be offered.

## Sub-features

- `draw`: Bars or Dots. `values`: As is, or vs average. `scale`: Linear or Log.
- `show`: All, Top 10, 15 or 25. `sort`: by Label or Value. `labels`: Auto, Rotate or Hide.
- **List** (Chart → List, or `look.as: "list"`): a bar chart drawn as rows with tick boxes. Ticks select rows on every other chart and the headline numbers; the list's own numbers stay whole. The line under the headline numbers names what is ticked.

## How to get to it (user POV)

- Choose the pencil at the top right of a chart. Bars or Dots are on `Mark`, Values, Show and Sort on `Data`, Scale and Labels on `Style`.
- Type the change in the prompt box: see [Prompts without a model](./prompts.md).

## Driving it with drive.mjs

Preconditions: the baseline.

- **Every chart, every option.** Run `drive.mjs matrix`. It ends with `156 passed, 0 failed`.
- **One chart.** Run `drive.mjs matrix --chart state`. It ends with `72 passed, 0 failed`.
- **A rate against the average.** Run `drive.mjs show --chart grade --set "Values=vs average"`. A and B are below the zero line, C, D and E above, and the legend reads `Zero is the overall value · 5.58`.
- **A total against the average.** Run `drive.mjs show --chart state --set "Chart=Dots,Values=vs average"`. Six states are right of zero, and the legend reads `Zero is the average per addr_state · 47.59`.
- **A list, and what ticking it does.** Run `drive.mjs steps "menu Amount lent by state" "tab Mark" "click List" "press Escape" "tick Amount lent by state | CA" "tick Amount lent by state | TX" "see 14,910 of 56,371 rows" "see 26.4% of 56,371" "see addr state CA, TX" "click Clear selection" "see Click bars or ticks"`. 14,910 is CA and TX in the CSV without its last, unfinished month.
- **Differences on a log scale.** Run `drive.mjs show --chart grade --set "Values=vs average,Scale=Log"`. The axis runs from −10 to 10 and every bar stays inside the chart.

## Gotchas

- Not every chart has every row. Dots have no Sort, because they are always ranked. Sort is only on Default rate by grade. Month and interest rate have only Scale.
- On upright bars, Rotate turns the labels, not the bars.
- Only a bar chart without color groups or "vs average" can be a list; the Tool refuses others and says why. The model picks a list on its own when asked to "pick a few states", because `chart.update`'s summary and example describe it. Nothing in the code decides when a chart becomes a list.
- "vs average" compares a rate with the rate over all loans, but a total with the average state. The total itself would put every state below zero.
- A dashboard filter doesn't move the average. This is how the app works today, and nothing here checks it.
- After a code edit, a tab that was already open can keep old legend numbers: hot reload gives it a second, empty database. Reload the tab before believing a bug there.
