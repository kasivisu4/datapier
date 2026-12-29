# Supabase

Share links and workspaces need one Supabase project. `migrations/` is everything in its database:

- **Share links:** the `shares` table and the `shares` storage bucket.
- **Workspaces:** members and their roles, Data Products and their versions, what was checked, the flags on them, the newest version each person saw, the audit log, and the private `snapshots` bucket for their data.
- **Datasets:** the registry of a workspace, and its raw and cleaned source files in the same bucket. A Viewer can list and open only the data of a published version.
- **The rules for who can do what.** Nobody writes to the workspace tables directly: each action is a function that checks the person's role and writes one audit event with the change.

`src/app/database.test.ts` runs these files on a Postgres in memory (PGlite) and tries to get around them. It stands in for Supabase's sign-in and storage service, so check a change to the storage rules on a real project, or with `supabase start`, before you release it.

To run your own:

1. Create a project and run the files in `migrations/` in order.
2. In Authentication → Sign In / Providers, turn on GitHub or Google. The sign-in screen shows the ones that are on. With none on, nobody gets in.
3. In Authentication → URL Configuration, add your app's address to the redirect URLs, ending in `/**`.
4. Put the project's URL and publishable key in `.env.local` as `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY`. An empty URL turns accounts and sharing off.

The publishable key is meant to be public. Never put the secret key in this app.

Keep email sign-up off, or keep its confirmation on. An invitation is for an email address, and only a confirmed one counts.
