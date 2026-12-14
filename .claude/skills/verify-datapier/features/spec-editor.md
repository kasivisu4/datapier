# Spec editor

The Spec tab: a chart's Mosaic spec as YAML, with the chart it draws beside it.

## Sub-features

- Pick one chart or the whole dashboard.
- Edit the spec; the chart redraws. Reset puts it back.
- A mistake keeps the last good chart and says what is wrong.
- Only loaded data can be read. The dashboard never changes.
- Copy, Export YAML, Export JSON.

## How to get to it (user POV)

- Choose Spec at the top.

## Driving it with drive.mjs

Preconditions: the baseline. `retype <old> => <new>` selects text in the editor with the mouse and types over it.

- **Edit and reset.** `drive.mjs steps "click Spec" "see No problems" "pick Chart to edit | Default rate by grade" "see No problems" "retype #4381b8 => #d97706" "see Edited" "shot orange" "click Reset" "gone Edited"`
- **Mistake.** `drive.mjs steps "click Spec" "see No problems" "retype lineY => lineZ" "see Unrecognized mark type: lineZ" "shot wrong"`
- **Side pane.** `drive.mjs steps "click Spec" "pick Chart to edit | Whole dashboard" "see Shown at" "shot pane" --width 760`
- **Read-only.** `drive.mjs steps "click Spec" "see No problems" "retype from: loans => from: secrets" "see not a loaded dataset"`

## Gotchas

- The read-only journey ends with a console error: that is the refusal itself.
- The editor draws only the lines near the screen, so `retype` finds text near the top.
