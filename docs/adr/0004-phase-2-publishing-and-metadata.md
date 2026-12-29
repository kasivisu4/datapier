# Published versions are specs plus a frozen snapshot, behind roles and an append-only audit log

Status: accepted, 25 December 2026. Being built. It ships as one pull request; the checkpoints are in the [plan](../mvp-1-plan.md#how-phase-2-is-sliced).

An engineer publishes a **Data Product** and an executive reads it. Each published **Version** is two things: metadata (specs, layout, words, definitions) in Postgres, and a **snapshot** of the chosen columns in private file storage. The metadata never holds rows. The numbers come from compiling the specs and running the SQL in the reader's browser, on the snapshot, as DataPier does everywhere else.

Until now DataPier uploaded data only for a share link and had no accounts for anything else. Publishing needs a named reviewer, access that can be taken away, and a record of who did what. So everyone signs in, and the database enforces four roles.

## Considered options

- **Store each question's SQL and run that.** It is what answers do today. Rejected: there would be two ways to make a number, and only one would follow the definitions. Charts and questions are both specs.
- **Upload the browser's saved work as it is.** Rejected: it holds query results and column statistics, which are data.
- **Keep exploring open to anyone, and ask for a sign-in at Promote.** The first plan. Replaced by signing in first: work is saved to an account from the start, and there is one kind of user.
- **Query ClickHouse live for readers.** After the MVP: a server would have to hold credentials.
- **Host a model for readers, behind a Supabase Edge Function.** Dropped from phase 2: it adds a server, a key, limits and a privacy promise to keep, and reviewed questions already work without a model. Connections to cloud model providers can plug into today's model layer later.

## Rules

### Storage

1. **`MetadataStore` holds metadata only.** Chart and question specs, layout, styling, takeaways, definitions, roles, versions, reviews and audit events. A strict schema lists each field allowed in; an unknown one is refused. The local autosave blob (`src/app/autosave.ts`) is never sent.
   _Extended by [ADR 0005](./0005-several-sources-and-a-datasets-registry.md): it also lists a workspace's datasets, still without rows._
2. **`SnapshotStore` holds the data,** _and since [ADR 0005](./0005-several-sources-and-a-datasets-registry.md) raw and cleaned source files, which no Viewer can open,_ as compressed files in private Supabase Storage, each named by the SHA-256 of the exact bytes stored. A reader's browser checks the hash after downloading.
3. **Both are interfaces in `src/core`,** with a Supabase version and an in-memory one for tests.
4. **ClickHouse stays live in Explore,** and Promote copies the chosen columns into a snapshot.
5. **A published Version never changes.** New data or an edit makes the next one.

### Specs

6. **One path from spec to number.** The compiler writes the SQL for charts and questions alike. An engineer reviews the compiled SQL beside its spec.
7. **A Version records what it was compiled with:** the versions of the spec format, the compiler and the Domain pack, since packs write the SQL behind definitions and measures. A change that alters compiled SQL gets a new compiler version, and the old one keeps working for the Versions that name it.

### Roles

8. **Four, each including the one before:**

| Role | Adds |
| --- | --- |
| Viewer | Work on their own data in Explore. Read published versions, run reviewed questions, ask their own. Never sees Build or a draft |
| Analyst | Promote; edit, submit and delete their own drafts |
| Engineer | Review any draft, preview as an executive, confirm definitions, review questions, list shared connections (the address, never a password), Approve & Publish, Request changes |
| Owner | Manage members and roles, withdraw a version, Publish to public, view the audit log, purge a version's data, override a blocking error, delete any draft, delete the workspace |

9. **The database decides,** from the members table, on every request. The app's own checks are only for showing the right buttons.
10. **There is always an Owner.** The last one can't leave, be removed or be given a lower role.
11. **The team is called a Workspace.** Explore, Build and Brief are modes. Someone who signs in without an invitation creates one.
12. **Only a person publishes.** An engineer may verify their own work; the footer's details and the audit log say so.

### Audit log

13. **One event per action, in the same transaction.** If the event can't be written, the action doesn't happen.
14. **It can only be added to.** No caller may change or delete an event. Each has a number in its workspace's sequence, so a gap would show.
15. **An event holds** `actor.kind` (`person`, `agent` or `system`), who it was, `roleAtTime`, `requestId`, `seq`, the target, and safe details: IDs, counts, hashes and fixed words. Never rows, SQL or secrets.

### Who can read

16. **Everyone signs in with Supabase first,** in every mode. The one exception is the demo (added below).
17. **A Data Product is private to its workspace.** Share links can't be used to get around that.
18. **Publish to public** is for an Owner, is off by default, says what will be seen, and is audited.

### Models

19. **Reviewed questions need no model.** Their specs are compiled and run in the browser.
20. **Typed questions go to the reader's own connected model,** through the model layer DataPier has today, with its rules on what a model may see. It writes a question spec, never SQL. With none connected, Brief says so and offers the reviewed questions.
21. **Phase 2 has no Supabase Edge Functions.** The database's own rules check every request.

### Maker and checker

**Added to phase 2 on 25 December 2026, after the rest was built.** Rules 22 to 27 are built, with the [defaults below](#from-maker-and-checker-rules-22-to-28). Rule 28 was left for phase 3, and is [built now](#review-and-governance-added-27-december-2026).

The **maker** submits a draft and the **checker** decides on it. They are parts someone plays on one version, not roles: the four roles stay as they are. An Analyst or above can be the maker, and an Engineer or Owner the checker.

22. **Every version has a Review Artifact, made by DataPier and frozen with it.** Nobody writes or edits it. It has three parts:
    - **Data and PII manifest:** the columns included and left out, with left-out columns that may identify a person highlighted; the row count; where the data came from; the snapshot's SHA-256; and, for an existing product, what changed since v(N-1).
    - **Specs with their SQL:** every chart spec and reviewed question spec beside the exact compiled SQL that runs when someone reads the version.
    - **Pre-flight checks:** pass, warn or fail for unconfirmed definitions, columns with many missing values, broken charts and stale takeaways.
23. **Submit for review** takes an optional short release note ("What changed in v2") and asks the maker to confirm, before anything is uploaded, what leaves the browser and who can read it.
24. **The checker chooses Approve & Publish or Request changes.** Request changes sends the draft back to the maker with a short note. The maker sees it in Explore, and may promote again over that draft, with new data too (27 December 2026, #69).
25. **A last confirmation in plain English comes right before publishing,** such as "Publishing v2 to Workspace · 3 PII columns excluded · 4 reviewed Q&A specs".
26. **Publish to public asks the Owner to type the Data Product's name** before it becomes public.
27. **Each publication leaves a sign-off record that never changes:** `maker`, `checker`, `timestamp`, `self_verified` (true or false), the release note, the snapshot hash and the hash of the compiled SQL. Checking your own work stays allowed in phase 2, for teams too small for a second person.
28. **Left for phase 3:** a strict four-eyes setting ("Require a different reviewer"), and compliance packets exported as PDF or JSON.

How it is built:

- **The maker's browser makes the artifact,** when they submit. The database has no DuckDB, and no Edge Functions (rule 21), so it can't compile a spec or count a row. It checks what it can: the shape, the snapshot's hash, that the columns and specs are the ones in the draft, and it works out the hash of the SQL itself. So the row count, the pre-flight results and the SQL text are what the maker's app reports, not proof.
- **Saving a draft takes it out of review.** Its artifact and SQL are removed, and it is submitted again. What is published is always what was submitted.
- **The compiled SQL has a table of its own,** `sql_evidence`. No function runs it. The sign-off keeps its hash.
- **The artifact, the SQL and the sign-off are for the people who may read a draft of that version.** Readers see "Verified by" as before.
- **Request changes needs the permission to check a draft,** which an Engineer has. There is no new permission.
- **Drafts submitted before this have no artifact,** so they are submitted again. Versions published before have no sign-off, and the app says so.

## Consequences

- **The first pillar has new wording.** The data is uploaded only through Promote or a share link. What does leave earlier is the metadata of saved work.
- **Metadata can still name values.** A filter on `region = 'East'`, a group of states or a written takeaway holds words and numbers from the data. They are part of the spec, so they are allowed, in their own fields and with size limits. "Metadata only" means no rows and no results, not that no value ever appears.
- **Answers need a spec.** Today `answer.show`, pinned answers and SQL tiles hold SQL text. Questions move to specs. What the spec language can't say can't be promoted or reviewed, so SQL tiles stay in Explore.
- **Keeping the numbers the same is lasting work.** Old compiler versions have to stay, with tests that hold their output still. DuckDB is upgraded too; the same tests run on each upgrade.
- **An upload isn't part of the database's transaction.** The file goes first and counts for nothing until the transaction that names it commits. Files that no draft or version names are cleaned up.
- **Files can be shared by versions.** Two versions of the same data have the same hash. Deleting a draft or purging a version removes a file only when nothing else names it. Paths start with the workspace, so a hash never shows that another workspace has the same data.
- **A purge leaves the record.** The version, its reviews and its events stay; its data is gone, and it can't be opened again.
- **The server can't tell an agent from the person it works for.** Both use the same signed-in tab. Tools marked person-only are refused to agents in the app, as now, and the database can prove only who was signed in. `actor.kind: agent` is what the app reports, not proof.
- **Taking access away works for the next request.** A snapshot someone has already downloaded can't be recalled.
- **The code still says workspace for a mode,** in `src/core/workspaces.ts` and the Tool `layout.openWorkspace`. The Tool is public, so renaming it needs a minor version and a changelog note.
- **DataPier now depends on the sign-in service.** If it is down, nobody new gets in. The sign-in providers have to be switched on in the Supabase project before this ships, and the journeys in `verify-datapier` need a test account.

## Open questions

Each has a default that follows the locked decisions as written, so work can start. Kasi decides.

1. **Do readers of a public product sign in?** "No anonymous access" and "public reports" pull apart. Default: anyone may open it, but only after signing in.
2. **What happens to share links?** Today anyone signed in can make one from their own file, and anyone can open it without an account. Default: a link from a person's own file keeps working, opening one needs a sign-in like everything else, and a link can't be made from a Data Product. Links already sent out would then ask for a sign-in too.
3. **Is a column that may identify a person blocked, or only unticked?** Default: unticked, and ticking it asks for a confirmation that the audit log records.
4. **Is the source query stored as text?** The plan has Promote record it, and it isn't in the list of allowed metadata. Default: keep it with the draft for engineers to read, never run it, never show it to Viewers, and never put it in the audit log.
5. **Does each autosave write an audit event?** Default: yes, because every write is recorded. Saves are grouped, so it is one event per save and not one per click. An Owner can then see that someone saved work, though not what it holds.
6. **What happens to the audit log when an Owner deletes the workspace?** Default: it is kept, closed, for a set time, and then deleted with the rest. The time is not chosen.
7. **How does a copy without Supabase run?** Today an empty address turns sharing off and the rest works. Default: a hosted copy needs a project, and local development and tests use the in-memory stores with a test account.

### From maker and checker (rules 22 to 28)

These are where the new rules meet a rule above, or the code as built. They are built with the defaults, which hold until Kasi decides.

8. **May the Review Artifact hold SQL text?** Rules 1, 13 and 15 keep SQL out of the metadata and the audit log. Default: yes, as evidence, stored apart from both, for people who may read drafts. Nothing ever runs from it: readers still compile the specs. SQL can name values used in filters, as specs already do.
9. **May the names of left-out columns be uploaded?** Before this they never left the browser, and only the columns that go in were stored. The manifest needs them. Default: the name and whether it may identify a person, never a value or a type, and Promote says so before uploading.
10. **How are missing values recorded?** Column statistics are refused in the metadata. Default: the artifact stores the column's name and pass, warn or fail, not the percentage. The thresholds are provisional: over half of the values missing warns, and all of them fails.
11. **When is "before anything is uploaded"?** Today Promote uploads the data and asks for confirmation first, and Submit for review comes later and uploads nothing. Default: the confirmation stays in Promote, and Submit repeats what is already uploaded and who can read it.
12. **Does a failed pre-flight check block publishing?** Only an unchecked question does, and phase 3 brings errors that block. Default: the same in phase 2, and the last confirmation names each failure. Since phase 3 an open error flag blocks; a failed pre-flight check on its own still doesn't.
13. **Must a draft be submitted before it is published?** Before this an Engineer could publish a draft nobody submitted. Default: yes, and someone working alone does both steps.
14. **Who is the maker when several people edited a draft?** Today a version is marked as the publisher's own work if they edited any of it. Default: the maker is whoever submitted it, and `self_verified` is true if the publisher edited any of it or submitted it.
15. **Where do the free-text notes go?** Audit events hold only fixed words. Default: the release note is in the sign-off record and the change note is with the draft; the audit events say only that they happened.
16. **Is typing the name once enough?** Once a product is public, each later version is public as soon as an Engineer publishes it. Default: yes, and the last confirmation then says "to the public" instead of naming the workspace.
17. **What does the button say?** It was "Verify & Publish", and readers see "Verified by". Default: the button becomes "Approve & Publish", and "Verified by" stays.
18. **What does a purge leave?** Default: the sign-off record and the hashes stay, and the SQL text goes with the data.

## What the security review changed (25 December 2026)

The access rules were read and tried as someone who goes around the app (`src/app/database.test.ts`). Three things changed:

- **Public products can't be listed.** The tables showed every public version to anyone signed in. Now they show only your own workspaces, and a public product is read by its ID with `get_published`.
- **Opening a share link needs an account in the database**, not only in the app: guests can call no function and read no file.
- **No Tool that takes SQL runs for a model or an agent on a published version**, not only `answer.show`.

Known and left: anyone who signs in can make workspaces and fill the shared storage up to its limit, which stops new uploads for everyone but loses nothing.

## The demo (added 25 December 2026)

Kasi's decision: a visitor can look around before they make an account. **Try the demo** on the sign-in screen opens the sample in a workspace in memory, for that tab only. It works as a copy without a Supabase project does, so the database rules don't change and nothing in it can reach the project.

We didn't choose one demo account that everybody signs in to: its visitors would see and change each other's work, and could fill the shared storage.

## Review and governance (added 27 December 2026)

The first part of phase 3, in `supabase/migrations/20261227160000_review_and_governance.sql`.

- **The cleaning query is the one SQL kept in the metadata that runs.** An engineer writes it, it is stored with the draft, and it goes through the read-only guard every time it runs, on every computer. It has to give back the file's own columns, and the same rows each time, so `random()` and `now()` are refused. Rules 1 and 13 still hold for everything else: no other SQL in the metadata is run.
- **A flag holds names, counts and words someone wrote.** There is no column for rows or results. **Show the rows left out** runs in the browser of the person who clicks it.
- **The fixed checks run in a browser,** like the Review Artifact (rule 21): the maker's when they submit, and again in the checker's when they publish. The database can't count rows. It refuses to publish over an open error it knows of.
- **How much is unexplained decides, not each part.** Rows a confirmed definition leaves out are listed and not flagged. If the rest is over 5% of the file, each part of it is an error, however small.
- **An error a check found can't be closed by hand.** It goes when the reason goes, when someone confirms the definition behind it, or when an Owner overrides it with a note. A person's own flag can be resolved by hand.
- **A model's flags never block,** whatever severity it gives them. The database holds this, not only the app.
- **Only an Owner overrides.** The note is with the version, where its readers see it. The audit event says only that it happened, as in question 15.
- **A confirmed definition stays confirmed in the next version while it says the same.** Changed, it is assumed again.
- **A reader's question is seen by the reader and the people who review.** The reply may carry a question spec, never SQL or a result. It is not in the compliance packet.
- **Visits aren't audited.** The database keeps only the newest version each person saw, and only they can read it.
- **"Require a different reviewer" is off by default.** On, the database refuses an approval by anyone who submitted or edited the draft, Owners too.
- **The compliance packet is made in the browser** from what the person may already read. The PDF is a page the browser prints, so no library is added.
