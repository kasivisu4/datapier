# Chart editor

## Sub-features

- X, Y and color for one chart: any column that can be drawn there, how its values combine, and how dates are grouped.
- The kind of chart: Bars, Dots, Line, Histogram, Table, Number. Kinds the data can't draw are greyed out and say why.
- Title, axis name, number of bars in a histogram, Swap X and Y.
- Highlights, a line at a value, a note on one category, and a filter for this chart or the whole dashboard.
- Trying kinds: after any other kinds, the first one is the chart it was, with its title, notes and scale.
- Prompt: Enter sends, Shift+Enter starts a new line, and only ideas this chart can follow are offered.
- Columns to drag are in the Data tab, under the axes. The Spec tab draws a second chart only for an edited text.
- Reset, Remove (added charts only), and `+ Add chart` above the dashboard.

## How to get to it (user POV)

Choose the pencil at the top right of a chart. The editor opens over the dashboard with a live picture of the chart, and tabs: Prompt, Data, Style, Spec. `Done`, Escape or a click outside closes it and keeps the changes; `Discard` drops them.

## Driving it with drive.mjs

```bash
node .claude/skills/verify-datapier/drive.mjs edit
```

It writes a small file of five countries, so every number is known, and works through each control. It passes when tables, marks, points on lines and titles all match, and the console has no errors. `src/spec/chartEdit.data.test.mjs` covers the combinations: every kind to every other, with every column and calculation offered.

## Gotchas

- The rows are named after what is seen. Bars with long names turn sideways by themselves, so their categories are then on the Y axis, although the Chart spec has them on `x`.
- A change of X or Y writes a new title, so find the card by `data-tile`, not by its title.
- SQL and answer tiles only offer the kind of chart: their SQL decides the rest.
