# Chart options panel

## Sub-features

- X, Y and color for one chart: any column that can be drawn there, how its values combine, and how dates are grouped.
- The kind of chart: Bars, List, Line, Area, Dots, Histogram, Table, Number. List is a bar chart drawn as rows with tick boxes, and drops color groups (see [Chart options](./chart-options.md)). A SQL or answer tile offers only Bars, Line, Table and Number. Kinds the data can't draw are greyed out and say why.
- Scales: linear, square root or log, a range, where a line or dots start, and color schemes. Bars and dots can be colored by a number.
- Title, axis name, number of bars in a histogram, Swap X and Y.
- Highlights, a line at a value, a note on one category, words on the plot (dragged, or moved with the arrows), and a filter for this chart or the whole dashboard.
- Theme (Settings, Appearance): System, Light or Dark changes every color without drawing a chart again.
- Trying kinds: after any other kinds, the first one is the chart it was, with its title, notes and scale.
- The prompt box at the bottom is aimed at the chart: Enter sends, Shift+Enter starts a new line, and only ideas this chart can follow are offered.
- Columns to drag are on the Data tab, under the boxes. **Edit as spec…** in the chart's ⋯ menu has the chart's own spec, which Apply draws, and the Mosaic spec, which draws a second chart only for an edited text.
- Reset, Remove (added charts only), and `Add chart` in the dashboard's ⋯ menu.

## How to get to it (user POV)

Choose the pencil at the top right of a chart. Its options open beside the dashboard, with tabs: Data, Mark, Style, Filter, and the chart itself changes. Escape or ✕ closes them and keeps the changes; `Undo all` drops them.

## Driving it with drive.mjs

```bash
node .claude/skills/verify-datapier/drive.mjs edit
```

It writes a small file of five countries, so every number is known, and works through each control. It passes when tables, marks, points on lines and titles all match, and the console has no errors. `src/spec/chartEdit.data.test.mjs` covers the combinations: every kind to every other, with every column and calculation offered.

## Gotchas

- A histogram has two rows called Scale: the numbers first, then the rows. `window.__row` takes the last.
- Bars move for a moment after a change. Wait before measuring them.

- The rows are named after what is seen. Bars with long names turn sideways by themselves, so their categories are then on the Y axis, although the Chart spec has them on `x`.
- A change of X or Y writes a new title, so find the card by `data-tile`, not by its title.
- SQL and answer tiles only offer the kind of chart: their SQL decides the rest.
