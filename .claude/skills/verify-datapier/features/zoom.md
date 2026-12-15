# Zoom

## Sub-features

- Dates: year or quarter → months, month or week → days. A dragged range picks the finest grouping that still fits.
- Numbers: one histogram bar, or a dragged range, cut into narrower bars.
- Every other chart, the numbers on top and answers show the same part. "Zoomed to Jun 2014 ✕" above the dashboard says so and goes back out.
- The path under the chart ("All dates › 2014 › Mar 2014") goes back to any level. Undo works too.
- Quarters: labelled Q1, Q2 on lines and bars, also from files that write them as text (2026-Q1, 2027Q2).

## How to get to it (user POV)

Double-click a bar, or a point on a line. Or click a bar, or drag across a line or histogram, and choose `Zoom in to …` under the chart.

## Driving it with drive.mjs

```bash
node .claude/skills/verify-datapier/drive.mjs zoom
```

It passes when the bars, points and row counts at each level match the file, labels are short and don't overlap, and the rest of the dashboard shows exactly the rows of the zoomed part, at each level and after Undo.

## Gotchas

- A click or a drag also filters the other charts, and the line under the headline numbers names it. Nothing moves, but the charts redraw: wait before clicking under the chart.
- Days are as far as dates go, even when the column has times.
- Zooming drops notes tied to one category and lines at a fixed value until you are back out.
