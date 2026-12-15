# Undo and hidden tiles

A chart can be hidden and brought back, and every change can be undone.

## Sub-features

- `hide`: take a chart off the dashboard. `undo`: revert the last change.

## How to get to it (user POV)

- Choose the pencil at the top right of a chart, then `Hide tile`. Hidden charts are listed under the dashboard after `Hidden:`.
- Choose `Undo` at the top right.

## Driving it with drive.mjs

Preconditions: the baseline.

- **Hide and undo.** Run `drive.mjs steps "menu Default rate by grade" "click Hide tile" "see Hidden:" "shot hidden" "click Undo" "gone Hidden:" "menu Default rate by grade" "shot back"`. The second `menu` step proves the chart itself is back.
- **Undo an option.** Run `drive.mjs steps "menu Default rate by grade" "click vs average" "see Zero is the overall value" "click Done" "click Undo" "gone Zero is the overall value"`.

## Gotchas

- Undo reverts one change at a time. Two options picked need two Undos.
