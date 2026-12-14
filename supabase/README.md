# Supabase

Share links need one Supabase project. `migrations/` is everything in its database: the `shares` table, the `shares` storage bucket, and the rules for who can do what. Nothing else in DataPier uses it.

To run your own:

1. Create a project and run the files in `migrations/` in order.
2. In Authentication → Sign In / Providers, turn on GitHub or Google. The Share dialog shows the ones that are on.
3. In Authentication → URL Configuration, add your app's address to the redirect URLs, ending in `/**`.
4. Put the project's URL and publishable key in `.env.local` as `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY`. An empty URL turns sharing off.

The publishable key is meant to be public. Never put the secret key in this app.
