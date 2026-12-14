# Arranging charts

Every chart has its own place, width and height on a 12-column grid. The dashboard shows the result while you drag.

## Sub-features

- Pull a bottom edge: only that chart grows. What is under it moves down, what is beside it stays, and charts below rise into any space that opens. One tall chart beside two takes one pull.
- Pull a right edge to share the width with the chart beside it. Pull the corner for both.
- Drag a chart beside, above or below another, or onto its middle to trade places. Words at the pointer say which.
- Drop a chart into an empty space, or choose `+ Add a chart here` in it.
- Double-click a right edge for the full width, a bottom edge for automatic height.
- Esc puts everything back. Undo takes back a drag or a pull in one step.
- A selection made on a chart stays while charts are resized.

## How to get to it (user POV)

- Point at a chart: its edges show a short bar, and its corner a mark. On a touch screen they are always there.
- Press on a chart's header and drag. On a touch screen, use the dots before the title.
- Edges take keyboard focus and arrow keys.

## Driving it with drive.mjs

```bash
node .claude/skills/verify-datapier/drive.mjs layout
```

It grows one chart and checks that no other changed size, fills the space that opens, drags to every side of another chart, pulls a corner, and presses Esc in the middle of a drag. After each, cards must not overlap, float or leave the page, and Undo must bring the start back.

As single steps:

- **Widths.** `drive.mjs steps "pull Default rate by month | right | 190" "widths Default rate by month 67 / Default rate by grade 33" "click Undo" "widths Default rate by month 50"`
- **Side pane.** `drive.mjs steps "drag Loans by interest rate | above | Default rate by month" "arranged" "shot pane" --width 760`
- **Selection survives.** `drive.mjs steps "brush Loans by interest rate" "see selection on a chart" "pull Amount lent by state | right | -120" "see selection on a chart" "shot brushed" --height 1400`. In the picture, the month line must not jump between 0 and 100%.

## Gotchas

- `rows` describes full rows only. For anything else use `arranged`, `alone` and `spaces`.
- Empty spaces are allowed. One beside the last chart counts in `spaces` too.
- Near the top and bottom of the window the page scrolls under the pointer, so a target out of sight takes a moment to reach.
- The dashboard has one column below 600px. There, only above and below work.
