# Share links

A link that opens a copy of the dashboard, with its data, for anyone.

## Sub-features

- Sign in, in a window of its own, without losing the loaded data.
- A warning with the number of rows and columns, then upload and create.
- A guest opens the link with no account and sees the same charts, including a chart drawn as a list, which they can tick to select.
- List, copy and delete your links. A deleted link stops working.

## How to get to it (user POV)

- Share, at the top right once the dashboard is built. Also the settings menu → Sharing, before any data is loaded.
- Opening: go to the link.

## Driving it with drive.mjs

- **Whole journey.** `drive.mjs share`. Before sharing it sets Default rate by grade to Dots and Amount lent by state to the top 10 drawn as a list. The guest must see the same marks and list rows, and ticking the first row must bring up Clear selection.
- **As on the published site.** `drive.mjs share --single-thread`

## Gotchas

- The sharing service is `fake-cloud.mjs`, in memory. It proves the app's side only. The access rules live in `supabase/migrations`: check those in the real project, in a block that raises its results as an error so that nothing is kept.
- The stand-in doesn't prove real GitHub or Google sign-in. That needs a person.
- A share link checks every chart setting against a fixed list (`src/core/share.ts`). A new `look` setting that isn't on it makes the link fail for the guest only: making the link still works. If you add a chart setting, run this journey.
