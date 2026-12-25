# Published versions are specs plus a frozen snapshot, behind roles and an append-only audit log

Status: accepted, 25 December 2026. Not built yet; the slices are in the [plan](../mvp-1-plan.md#how-phase-2-is-sliced).

An engineer publishes a **Data Product** and an executive reads it. Each published **Version** is two things: metadata (specs, layout, words, definitions) in Postgres, and a **snapshot** of the chosen columns in private file storage. The metadata never holds rows. The numbers come from compiling the specs and running the SQL in the reader's browser, on the snapshot, as DataPier does everywhere else.

Until now DataPier uploaded data only for a share link and had no accounts for anything else. Publishing needs a named reviewer, access that can be taken away, and a record of who did what. So everyone signs in, and the database enforces five roles.

## Considered options

- **Store each question's SQL and run that.** It is what answers do today. Rejected: there would be two ways to make a number, and only one would follow the definitions. Charts and questions are both specs.
- **Upload the browser's saved work as it is.** Rejected: it holds query results and column statistics, which are data.
- **Keep exploring open to anyone, and ask for a sign-in at Promote.** The first plan. Replaced by signing in first: work is saved to an account from the start, and there is one kind of user.
- **Four roles.** Replaced by five: an Admin takes the daily work, so there can be few Owners.
- **Query ClickHouse live for readers.** After the MVP: a server would have to hold credentials.
- **Tie the hosted model to one provider.** Rejected: open-source models come first, and an organization may need another one later.

## Rules

### Storage

1. **`MetadataStore` holds metadata only.** Chart and question specs, layout, styling, takeaways, definitions, roles, versions, reviews and audit events. A strict schema lists each field allowed in; an unknown one is refused. The local autosave blob (`src/app/autosave.ts`) is never sent.
2. **`SnapshotStore` holds the data,** as compressed files in private Supabase Storage, each named by the SHA-256 of the exact bytes stored. A reader's browser checks the hash after downloading.
3. **Both are interfaces in `src/core`,** with a Supabase version and an in-memory one for tests.
4. **ClickHouse stays live in Explore,** and Promote copies the chosen columns into a snapshot.
5. **A published Version never changes.** New data or an edit makes the next one.

### Specs

6. **One path from spec to number.** The compiler writes the SQL for charts and questions alike. An engineer reviews the compiled SQL beside its spec.
7. **A Version records what it was compiled with:** the versions of the spec format, the compiler and the Domain pack, since packs write the SQL behind definitions and measures. A change that alters compiled SQL gets a new compiler version, and the old one keeps working for the Versions that name it.

### Roles

8. **Five, each including the one before:**

| Role | Adds |
| --- | --- |
| Viewer | Read published versions, run reviewed questions, ask the hosted model. Never sees Build or a draft |
| Analyst | Promote; edit, submit and delete their own drafts |
| Engineer | Review any draft, preview as an executive, confirm definitions, review questions, Verify & Publish |
| Admin | Withdraw a version, delete any draft, manage listed connections, settings and the model limit, view the audit log, invite and remove people and set roles up to Engineer, Publish to public |
| Owner | Manage Admins and Owners, override a blocking error, purge a version's data, delete the organization |

9. **The database decides,** from the members table, on every request. The app's own checks are only for showing the right buttons.
10. **There is always an Owner.** The last one can't leave, be removed or be given a lower role.
11. **The team is called an Organization.** Workspace already means Explore, Build and Brief. Someone who signs in without an invitation creates one.
12. **Only a person publishes.** An engineer may verify their own work; the footer's details and the audit log say so.

### Audit log

13. **One event per action, in the same transaction.** If the event can't be written, the action doesn't happen.
14. **It can only be added to.** No caller may change or delete an event. Each has a number in its organization's sequence, so a gap would show.
15. **An event holds** `actor.kind` (`person`, `agent` or `system`), who it was, `roleAtTime`, `requestId`, `seq`, the target, and safe details: IDs, counts, hashes and fixed words. Never rows, SQL or secrets.

### Who can read

16. **Everyone signs in with Supabase first,** in every workspace.
17. **A Data Product is private to its organization.** Share links can't be used to get around that.
18. **Publish to public** is for an Admin or Owner, is off by default, says what will be seen, and is audited.

### Hosted model

19. **One Supabase Edge Function,** in front of any OpenAI-compatible provider. The provider is configuration. The key stays in the function.
20. **It checks membership and the organization's limit,** then loads the schema and confirmed definitions itself.
21. **Only aggregates go in.** Results are capped in size and very small groups are left out.
22. **It is built last.** Reviewed questions and everything else work without it.

## Consequences

- **The first pillar has new wording.** The data is uploaded only through Promote or a share link. What does leave earlier is the metadata of saved work.
- **Metadata can still name values.** A filter on `region = 'East'`, a group of states or a written takeaway holds words and numbers from the data. They are part of the spec, so they are allowed, in their own fields and with size limits. "Metadata only" means no rows and no results, not that no value ever appears.
- **Answers need a spec.** Today `answer.show`, pinned answers and SQL tiles hold SQL text. Questions move to specs. What the spec language can't say can't be promoted or reviewed, so SQL tiles stay in Explore.
- **Keeping the numbers the same is lasting work.** Old compiler versions have to stay, with tests that hold their output still. DuckDB is upgraded too; the same tests run on each upgrade.
- **An upload isn't part of the database's transaction.** The file goes first and counts for nothing until the transaction that names it commits. Files that no draft or version names are cleaned up.
- **Files can be shared by versions.** Two versions of the same data have the same hash. Deleting a draft or purging a version removes a file only when nothing else names it. Paths start with the organization, so a hash never shows that another organization has the same data.
- **A purge leaves the record.** The version, its reviews and its events stay; its data is gone, and it can't be opened again.
- **The server can't tell an agent from the person it works for.** Both use the same signed-in tab. Tools marked person-only are refused to agents in the app, as now, and the database can prove only who was signed in. `actor.kind: agent` is what the app reports, not proof.
- **The function can't prove that results are aggregates.** They come from a browser. It limits their shape and size and refuses what isn't a grouped result from a question spec, and the security review covers what is left.
- **Taking access away works for the next request.** A snapshot someone has already downloaded can't be recalled.
- **DataPier now depends on the sign-in service.** If it is down, nobody new gets in. The sign-in providers have to be switched on in the Supabase project before this ships, and the journeys in `verify-datapier` need a test account.

## Open questions

Each has a default that follows the locked decisions as written, so work can start. Kasi decides.

1. **Do readers of a public product sign in?** "No anonymous access" and "public reports" pull apart. Default: anyone may open it, but only after signing in.
2. **What happens to share links?** Today anyone signed in can make one from their own file, and anyone can open it without an account. Default: a link from a person's own file keeps working, opening one needs a sign-in like everything else, and a link can't be made from a Data Product. Links already sent out would then ask for a sign-in too.
3. **Is a column that may identify a person blocked, or only unticked?** Default: unticked, and ticking it asks for a confirmation that the audit log records.
4. **Is the source query stored as text?** The plan has Promote record it, and it isn't in the list of allowed metadata. Default: keep it with the draft for engineers to read, never run it, never show it to Viewers, and never put it in the audit log.
5. **Does each autosave write an audit event?** Default: yes, because every write is recorded. Saves are grouped, so it is one event per save and not one per click. An Admin can then see that someone saved work, though not what it holds.
6. **What happens to the audit log when an Owner deletes the organization?** Default: it is kept, closed, for a set time, and then deleted with the rest. The time is not chosen.
7. **How does a copy without Supabase run?** Today an empty address turns sharing off and the rest works. Default: a hosted copy needs a project, and local development and tests use the in-memory stores with a test account.
