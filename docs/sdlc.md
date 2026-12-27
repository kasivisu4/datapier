# DataPier Software Development Lifecycle (SDLC)

How a change to DataPier goes from a problem to the live app, and who decides at each step. Terms are defined in [CONTEXT.md](../CONTEXT.md); the order of priority is set by the [pillars](./pillars.md).

```mermaid
flowchart LR
  S1["1. Problem and scope<br/>Kasi + Grok Bot"]
  S2["2. Spec, ADR and issues<br/>Claude Code"]
  S3["3. Isolated build and proof<br/>Claude Code"]
  S4{"4. PR review and deploy gate<br/>Grok Bot, then Kasi"}
  S5["5. Deploy and blind review<br/>GitHub Actions, then Persona Critics"]
  S6["6. Triage<br/>Kasi + Grok Bot"]

  S1 --> S2 --> S3 --> S4
  S4 -- "Kasi says merge" --> S5
  S4 -- "changes needed" --> S3
  S5 --> S6
  S6 -- "next loop" --> S1
```

## Roles

These are roles in building DataPier. They are not the four Roles of a Workspace (Viewer, Analyst, Engineer, Owner).

| Role | Who | Does |
| --- | --- | --- |
| Product Owner | Kasi | Sets product direction, approves scope tradeoffs, gives explicit approval to merge, and runs Supabase migrations by hand when a change needs one |
| Orchestrator and Reviewer | Grok Bot | Frames problems, challenges scope, coordinates Claude Code, checks CI and migration risks before a merge, and triages what the critics find after a deploy |
| Architect, Implementer and Code Reviewer | Claude Code | Owns ADRs, specs, implementation in isolated git worktrees, unit, integration and browser-journey tests, and code review |
| Blind Persona Critics | Independent reviewer agents | Test the live app after each deploy to GitHub Pages, with no PR context. See their [charter](./persona-critics-charter.md) |

## The six stages

### 1. Problem and scope framing

Kasi and Grok Bot.

- Start from real user friction or a critic's finding, not from a feature idea.
- Cut scope early and hard.
- Lock the product decisions and the acceptance criteria before moving on.

### 2. Spec, ADR and issue checkpoints

Claude Code, before any code.

- Update what the change touches: [`docs/adr/`](./adr/), the [MVP plan](./mvp-1-plan.md), [CONTEXT.md](../CONTEXT.md) and the checkpoints in GitHub issues.
- Look for conflicts in the schema, the Roles and the UX now, while they are cheap to fix. Questions about product direction go back to Kasi.

### 3. Isolated build and automated proof

Claude Code.

- Work on a new branch off `main`, in its own git worktree.
- Write unit, integration and browser-journey tests with the change.
- **Gate before a PR:** `pnpm typecheck`, `pnpm test` and `pnpm build` all pass, with zero failures. [CI](../.github/workflows/ci.yml) runs the same three on every PR.
- Browser journeys are not part of `pnpm test` or CI. Run the ones the change touches with [`verify-datapier`](../.claude/skills/verify-datapier/SKILL.md), and say in the PR which ones ran.
- **Quiet hours:** no commits, pushes, PRs or merges on weekdays from 9:00 AM to 5:00 PM EST. Weekends and holidays are exempt. Finished work waits, uncommitted, until 5:00 PM.

### 4. PR review and deploy gate

Grok Bot, then Kasi.

- Open a PR to `main`. Never auto-merge: a merge to `main` is a deploy.
- Grok Bot summarizes the scope, the CI status, and any Supabase SQL migrations or breaking changes.
- The deploy does not run migrations. If the PR adds a file to `supabase/migrations/`, the summary says so, and says whether Kasi must run it before or after the merge.
- Wait for Kasi's explicit "merge". Passing CI is not approval.

### 5. Deploy and blind persona-critic review

GitHub Actions, then the webhook, then the Persona Critics.

- A push to `main` runs [`deploy.yml`](../.github/workflows/deploy.yml), which typechecks, tests, builds and deploys to [GitHub Pages](https://kasivisu4.github.io/datapier/).
- Once the site is live, the workflow calls the post-deploy QA webhook. The address is the secret `DATAPIER_QA_WEBHOOK_URL`, and `DATAPIER_QA_WEBHOOK_KEY` is sent as a bearer token. If either is missing, the step is skipped and no review starts.
- **The rule:** the webhook sends only the commit SHA, the branch and the live URL. Never a PR diff or a list of changed files.
- The critics test the live app blind and without a script. Each has a [mission](./persona-critics-charter.md#the-four-critics), a real job to get done on a realistic dataset, and explores as that person would.
- They also pass work along the chain, from Analyst to Engineer to Executive, to test the [handoffs](./persona-critics-charter.md#cross-persona-handoffs) between roles.
- They report friction and how useful the app is for the work, with screenshots, and say which missions, handoffs and datasets the review covered.

> **Known gap:** `deploy.yml` also sends `commit_message` and `changed_files` today, which breaks this rule. Until they are removed from the workflow, whatever receives the webhook must drop both before a critic starts.

### 6. Triage and next loop

Kasi and Grok Bot sort every finding into one of three:

| Bucket | What goes in it |
| --- | --- |
| Fix now | Bugs, and usability or domain friction with a high impact |
| Next phase | Larger features |
| Won't fix | Everything else, with the reason |

Fix now and Next phase become GitHub issues and feed back into stage 1. Critics recommend; they don't decide.

## Standing UX and governance rules

These hold at every stage.

- **Ben Shneiderman's Eight Golden Rules of Interface Design.** Consistency, universal usability, informative feedback, dialogs that yield closure, error prevention, easy reversal, user control, and low short-term memory load. The [plan](./mvp-1-plan.md#phase-2-standing-ux-design-principles) says what each means here. A screen that breaks one is not done.
- **The Visual Information-Seeking Mantra.** "Overview first, zoom and filter, then details-on-demand."
- **Metadata only in the Supabase database.** It holds specs, layout, definitions, Roles, Versions and Audit events, never rows. Rows reach Supabase only as files in private storage, and only when a person chooses: the Snapshot of the columns picked in Promote, or a Share link. See [ADR 0004](./adr/0004-phase-2-publishing-and-metadata.md#storage).
- **Only people publish.** A Maker submits a Draft, and a Checker approves and publishes it or requests changes. An Agent never does either. One person may be both, and the Sign-off says so. See [ADR 0004](./adr/0004-phase-2-publishing-and-metadata.md#maker-and-checker).

The critics hold the live app to these rules: [Blind UX, Usability & Domain-Critic Agent Charter](./persona-critics-charter.md).
