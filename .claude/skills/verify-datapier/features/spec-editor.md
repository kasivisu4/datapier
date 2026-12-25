# Spec editor

The Spec panel: a chart's Mosaic spec as YAML, with the chart it draws beside it.

## Sub-features

- Pick one chart or the whole dashboard.
- Edit the spec; the chart redraws. Reset puts it back.
- A mistake keeps the last good chart and says what is wrong.
- Only loaded data can be read. The dashboard never changes.
- Copy, Export YAML, Export JSON.
- A chart's ⋯ menu has **Edit as spec…**: Chart (the Chart spec as YAML, applied with Apply or Cmd/Ctrl+Enter, so it does change the dashboard) and Mosaic (this editor, for that chart only, with no picker). This file covers the Spec panel in Build.

## How to get to it (user POV)

- Choose Spec in Build.

## Driving it with drive.mjs

Preconditions: the baseline. `retype <old> => <new>` selects text in the editor with the mouse and types over it.

- **Edit and reset.** `drive.mjs steps "go Build" "click Spec" "see No problems" "pick Chart to edit | Default rate by grade" "see No problems" "retype #3f3f46 => #d97706" "see Edited" "see Drawing…" "see No problems" "shot orange" "click Reset" "gone Edited"`
- **Mistake.** `drive.mjs steps "go Build" "click Spec" "see No problems" "retype lineY => lineZ" "see Unrecognized mark type: lineZ" "shot wrong"`
- **Side pane.** `drive.mjs steps "go Build" "click Spec" "pick Chart to edit | Whole dashboard" "see Shown at" "shot pane" --width 760`
- **Read-only.** `drive.mjs steps "go Build" "click Spec" "see No problems" "retype from: loans => from: secrets" "see not a loaded dataset"`

## Gotchas

- The read-only journey ends with a console error: that is the refusal itself.
- An edit redraws 350 ms after the typing stops, and "No problems" is still on screen until then: wait for `Drawing…` and then `No problems` before a picture, or it shows the old chart.
- "Whole dashboard" is in the picker only when more than one chart is drawn.
- The editor draws only the lines near the screen, so `retype` finds text near the top.
