# Share links

A link that opens a copy of the dashboard, with its data, for anyone.

## Sub-features

- Sign in, in a window of its own, without losing the loaded data.
- A warning with the number of rows and columns, then upload and create.
- A guest opens the link with no account and sees the same charts.
- List, copy and delete your links. A deleted link stops working.

## How to get to it (user POV)

- Share, at the top right once the dashboard is built. Also the settings menu → Sharing, before any data is loaded.
- Opening: go to the link.

## Driving it with drive.mjs

- **Whole journey.** `drive.mjs share`
- **As on the published site.** `drive.mjs share --single-thread`

## Gotchas

- The sharing service is `fake-cloud.mjs`, in memory. It proves the app's side only. The access rules live in `supabase/migrations`: check those in the real project, in a block that raises its results as an error so that nothing is kept.
- The stand-in doesn't prove real GitHub or Google sign-in. That needs a person.
