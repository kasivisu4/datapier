# Usability report: MVP 1, phases 1 and 1.5

25 December 2026, branch `feat/calmer-explore`. This is an expert review from walkthroughs and screenshots, not a study with real users. The order is my judgement of how much each point costs a person.

## Overall

The three workspaces are clear, and Explore now shows its charts without scrolling. Trust is handled well: Draft, the failed check and the rows left out are always in sight. The weakest points are **what happens without a model**, **status words that differ between pages**, and **actions that only show on hover**.

## Fixed in this round

- Filters no longer move while you use them, and quick picks are all kept.
- Active filters are said once, as chips you can remove, instead of twice.
- Charts with nothing to show say why.
- Files that can't be opened say what to do next.
- Menus stay on the screen on small phones, and the Predict window is not covered.

## Worth fixing next

| # | Finding | Suggestion |
|---|---|---|
| 1 | **Clear saved work** acts on one click, and can't be undone. Saving then stays off until other data is opened, so a reload loses the work still on screen | Ask first, and say what will be lost |
| 2 | The same file has three statuses: "Draft" in Explore, "Draft · 1 failed check" in Build, "Loaded · 56,371 of 57,282 rows" in Brief. Brief, the page people present from, does not say Draft at the top | One status, the same on every page |
| 3 | A question asked without a model is answered with "Connect LM Studio or Ollama in Model settings", but there is nothing to click. Brief has a link | Add the link in Explore too |
| 4 | A falling default rate is red and a rising one green. Red reads as bad, but here falling is good | Let each number say which way is good, or drop the color where it is unknown |
| 5 | Where sign-in isn't switched on, as in a local build, Share can still be clicked and then says links can't be made | Say so on the button, or hide it there |
| 6 | Chart actions, and the − and + on the numbers, show only on hover or keyboard focus. A new user with a mouse may not find them. Touch screens always show them | Keep the ⋯ button always in sight |

## Smaller points

| # | Finding | Suggestion |
|---|---|---|
| 7 | On a 390-pixel phone the file name disappears from the header once Undo shows | Shorten "1 of 5 checks failed" there |
| 8 | On a phone only part of the first active filter fits; the rest need a sideways swipe | Show the count and open a list |
| 9 | A chart beside one with a caption has blank space under it | Let the plot fill the card |
| 10 | Small trend lines stretch to fill their height, so a tiny change looks large | Set a smallest range |
| 11 | Amounts stay in millions when a filter leaves little: "Average $0.04M" | Choose the unit from what is shown |
| 12 | A bar chart left with one bar by its own filter compares nothing | Keep the other bars, faded |
| 13 | Setting one number to Detailed makes the whole row taller | Open the detail over the row |
| 14 | With other data, filters are named by their role: "Main measure", "Main category" | Use the column's name |
| 15 | Privacy says "Model: none at http://localhost:1234/v1" when no model is connected | Say "No model connected" |

## Still open in the plan

Direct labels on lines, clearer tooltips, text on a chart, and what Brief shows before data is open.

## What works well

- The number, what it is compared with and how many rows it covers are always together.
- Undo takes back filters, hidden charts and option changes, and a reload brings everything back.
- Refused SQL names the tables you can read.
- Dark mode, tablet and phone layouts hold up, and text is readable in all of them.
