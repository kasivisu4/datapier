# Workspaces, words and saved work

The menu on the left, Brief without a model, headings and notes on the dashboard, Focus mode, and a reload that loses nothing.

## Sub-features

- `go`: Brief, Build and Explore. `blocks`: a heading, a note with tick boxes, a takeaway. `focus`: menus away and back. `saved`: everything after a reload.

## How to get to it (user POV)

- The menu on the left has the three workspaces. The ⋯ at the top right of the dashboard adds a chart, heading, text, note, title or takeaway, and opens `Focus`.

## Driving it with drive.mjs

Preconditions: the baseline.

- **Reading the full dashboard.** `drive.mjs steps "go Brief" "click Open full dashboard" "label Filter by Grade" "label Filter by State" "press Escape" "label State: CA" "see 8,776" "bar Default rate by grade | 3" "see Draft — not verified" "gone Drag to move" "click Ask about this" "see What do you want to know?" "see CA" "see Selected: grade C"`. Add `--model` to let the model on this computer choose the filters.
- **A selection goes along.** `drive.mjs steps "go Brief" "click Open full dashboard" "drawn" "bar Default rate by grade | 3" "see 13,972 of 56,371 rows" "click Ask about this" "see Selected: grade C" "click Open full dashboard" "drawn" "see 13,972 of 56,371 rows" "click Clear" "gone 13,972 of 56,371 rows" "bar Default rate by grade | 3" "see 13,972 of 56,371 rows" "bar Amount lent by state | 1" "see 2,127 of 56,371 rows"`. All five grades stay drawn, and the same bar can be picked again after Clear.
- **With a real model.** `drive.mjs steps "go Brief" "wait 2500" "prompt Is the default rate rising?" "wait 1500" "answered" "shot rising" "click Pin" "go Explore" "drawn" "shot pinned" --model`: a line over every month, words that say newer months can't be compared, and no reply open over the dashboard. No tool name or "the person" in any reply.
- **When the model fails.** `drive.mjs steps "go Brief" "wait 2500" "cut" "prompt Is the default rate rising?" "see The model couldn't finish this." "shot folded" "click Why" "shot opened" --model`: a plain sentence, and the server's own words only after opening **Why**.
- **Stop.** `drive.mjs steps "go Brief" "wait 2500" "prompt What is the default rate by state?" "wait 1500" "label Stop" "see Stopped." --model`
- **Counts, units and notes.** `drive.mjs steps "see 56,371 of 57,282 rows" "see Average $47.59M" "go Brief" "click Open full dashboard" "drawn" "label About Default rate (by count) by month" "see not because lending got better" "bar Default rate by grade | 3" "wait 800" "see Grade C" "shot tooltip"`
- **On a phone, with no model.** `drive.mjs steps "go Brief" "click Open full dashboard" "drawn" "press Escape" "click Is the default rate rising?" "see Model settings" --width 390 --height 844`
- **Around the app.** `drive.mjs steps "go Brief" "see What do you want to know?" "shot brief" "click Open full dashboard" "see Default rate by grade" "press Escape" "see What do you want to know?" "go Build" "click Schema" "see grade" "go Explore" "see Default rate by grade"`
- **Words, then a reload.** `drive.mjs steps "label More for this dashboard" "label Add heading" "type How defaults moved" "press Enter" "see How defaults moved" "label More for this dashboard" "label Add note" "type - [ ] Send the file" "go Explore" "see Send the file" "reload" "see How defaults moved" "see Send the file" "shot words"`. The click outside the editor saves the note.
- **Explore's quiet line.** `drive.mjs steps "see Draft — not verified" "click 9 assumed definitions" "see What the numbers mean" "label Fold the definitions" "bar Default rate by grade | 3" "see 13,972 of 56,371 rows" "label Clear the selection" "see 1 of 5 checks failed"`
- **Build's review.** `drive.mjs steps "go Build" "see 1 failed check" "see 911 rows left out" "click Show the rows left out" "see 911 rows" "click Review" "label Confirm The latest month" "see ✓ Confirmed" "click Open in SQL" "see dupes" "click Schema" "see Columns the numbers use"`
- **Focus.** `drive.mjs steps "label More for this dashboard" "label Focus" "see Leave focus" "gone Loaded ·" "see Draft — not verified" "press Escape" "see Loaded ·"`

## Gotchas

- `go` opens the menu first on a phone. `drawn` waits until no chart is blank, `answered` until the reply is finished.
- Every visit to the app starts with nothing saved: the driver clears IndexedDB first. `reload` is the only step that keeps it.
- No model is connected, so Brief shows the questions that come with the data and says that answers need a model. Streaming and follow-up questions need a real one.
