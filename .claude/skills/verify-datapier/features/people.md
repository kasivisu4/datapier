# Accounts, workspaces and people

Everyone signs in first. Then they are in a workspace, with a role.

## Sub-features

- Sign in with a provider that is switched on; name a workspace, or join one you are invited to.
- The dashboard is saved to the account without its data. Another computer brings it back once the same file is open.
- An Owner invites by email, changes a role, removes someone. The only Owner can't leave.
- A Viewer has no Build. A new role, or being removed, counts from the next visit.
- Someone who was in before works without a connection. Signing out leaves nothing on screen.

## How to get to it (user POV)

- The first screen. Later: your name at the foot of the menu, and Settings → Workspace.

## Driving it with drive.mjs

- **Whole journey.** `drive.mjs people`. It starts signed out. Every other command starts as `owner`, in the workspace "Test team".
- Accounts are made by name: `cloud.account('vera')` is vera@example.com, `cloud.act('owner', 'set_role', {…})` does something as someone, and `cloud.state.next` is who the sign-in window signs in.

## Gotchas

- `fake-cloud.mjs` runs the real `supabase/migrations` in a Postgres in memory, so access rules are the real ones. Its sign-in and file store are stand-ins.
- `Page.navigate` in the driver empties the browser's saved work, and the account's. To test coming back, use `location.reload()`.
- The account gets the work 8 seconds after the last change, or when the tab is hidden.
