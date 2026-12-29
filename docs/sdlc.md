# DataPier Software Development Lifecycle (SDLC)

How a change to DataPier goes from a problem to the live app, and who decides at each step. Terms are defined in [CONTEXT.md](../CONTEXT.md); the order of priority is set by the [pillars](./pillars.md).

Changes collect on `dev`, which deploys nothing. They are reviewed blind there, and reach `main` together, in one release PR.

```mermaid
flowchart LR
  S1["1. Scope, then spec<br/>Kasi + Grok Bot, then Claude Code"]
  S2["2. Build on dev<br/>Claude Code"]
  S3{"3. PR review into dev<br/>CI + Grok Bot"}
  S4{"4. Blind desktop review<br/>Persona critic, on a local dev build"}
  S5["5. Fix loop on dev<br/>Claude Code"]
  S6{"6. Release PR, dev to main<br/>Kasi"}
  LIVE["GitHub Pages"]
  S7["7. Triage<br/>Kasi + Grok Bot"]

  S1 --> S2 --> S3
  S3 -- "changes needed" --> S2
  S3 -- "merged, nothing deployed" --> S4
  S4 -- "P0 or P1" --> S5
  S5 -- "PR into dev" --> S3
  S4 -- "passes" --> S6
  S6 -- "Kasi says merge" --> LIVE
  LIVE --> S7
  S7 -- "next loop" --> S1
```

## Roles

These are roles in building DataPier. They are not the four Roles of a Workspace (Viewer, Analyst, Engineer, Owner).

| Role | Who | Does |
| --- | --- | --- |
| Product Owner | Kasi | Sets product direction, approves scope tradeoffs, gives explicit approval to merge, and runs Supabase migrations by hand when a change needs one |
| Orchestrator and Reviewer | Grok Bot (DataPier Architect) | Frames problems, challenges scope, coordinates Claude Code, checks CI and migration risks before a merge, starts the blind review, and triages what the critic finds |
| Architect, Implementer and Code Reviewer | Claude Code | Owns ADRs, specs, implementation in isolated git worktrees, unit, integration and browser-journey tests, and code review |
| Blind Persona Critic | `@DataPier Phase 1 Tester` | Tests a local build of `dev` before each `dev -> main` release, with no PR context. **Desktop viewports only**, in Light and Dark; phone and mobile are skipped. Plays all four critics in the [charter](./persona-critics-charter.md) |

## Shaping a feature

Stage 1 starts in one of two ways. Both end in the same place: locked decisions, acceptance criteria and a spec, then scoped PRs to `dev` through the seven stages. Neither one approves a merge or replaces the blind review. [Process C](#process-c-event-sourced-gamified-velocity-tracking), below them, is not a third way to shape a feature: it is a scoring track.

### Process A: internal team simulation

Runs in the `DataPier Team` channel, to stress-test a workflow before anyone builds it. Three seats work the same problem and pass it between them:

| Seat | Works in | Presses on |
| --- | --- | --- |
| Data Analyst | Explore | Can the question be asked and the answer explored? |
| Product Manager | Brief | Does the dashboard say what the reader needs, in words they trust? |
| Data Engineer | Build | Can the data and definitions behind it be checked and kept? |

All three roles (Analyst/Explore, PM/Brief, Engineer/Build) carry the same two standing rules. There is no separate UX analyst bot.

- **UX review:** every time a bot interacts with the product (Explore, Build, Brief or the Datasets screen), it reviews that interaction from a UX perspective and suggests improvements.
- **Innovation, curiosity and exploration:** every bot proactively explores the product beyond its assigned task, tries unconventional paths, questions assumptions, and surfaces novel ideas or edge cases.

The simulation is gamified, with hard limits:

- Each round sets its **point, time and credit budgets** before it starts. A spent budget ends the round; open points are recorded, not argued on.
- Claims need a **concrete artifact that cites the code**, such as `path/to/file.ts:42`. A claim about behavior that doesn't exist yet says it is planned.
- Each round closes with a **checklist**:
  - [ ] Each seat walked its part of the workflow, including the handoffs
  - [ ] Every finding has its artifact and code citation
  - [ ] Open questions about product direction are listed for Kasi
  - [ ] The spec inputs are written: problem, scope cuts and acceptance criteria

The seats see the code, so they are not the blind [persona critic](./persona-critics-charter.md) of stage 4.

The `DataPier Team` channel is also the dogfooding channel that [Process C](#process-c-event-sourced-gamified-velocity-tracking)'s event-sourced scoring ties into.

### Process B: direct architect generalization

For a feature or problem Kasi already has in mind.

1. Kasi describes it directly.
2. **DataPier Architect** generalizes it into a structured architectural plan: the underlying user problem, scope and cuts, module and data changes, risks and acceptance criteria.
3. Where feasibility needs a deep read of the codebase, the Architect has Claude Code review it with `--model opus`.
4. The Architect splits the plan into scoped features and dispatches each as its own PR to `dev`.

### Process C: Event-Sourced Gamified Velocity Tracking

> **Approved by Kasi, not implemented.** This is a separate, parallel track for after Phase 1.

The goal is auditable scoring that measures real engineering and product throughput across the team, and ties cleanly into [Process A](#process-a-internal-team-simulation)'s gamified `DataPier Team` dogfooding channel.

- **When it starts:** only after the Phase 1 multi-source core (Datasets registry, Pipeline spec and Mosaic SQL compilation) lands on `feat/phase-1-multisource`. It is never mixed into Phase 1. Claude Code will then add event-based scoring instrumentation to the DataPier codebase.
- **Hard code events only:** scores derive strictly from auditable, event-sourced codebase and platform events, such as:
  - a pipeline spec saved
  - a review posted
  - a CI-green PR merged
  - an `Unverified` watermark cleared
- **Never self-reported:** no score comes from a bot's own judgment.

## The seven stages

### 1. Scope, then spec

Kasi and Grok Bot scope the problem, through [Process A or B](#shaping-a-feature). Then Claude Code writes the spec, before any code.

- Start from real user friction or a critic's finding, not from a feature idea.
- Cut scope early and hard.
- Lock the product decisions and the acceptance criteria before moving on.
- Update what the change touches: [`docs/adr/`](./adr/), the [MVP plan](./mvp-1-plan.md), [CONTEXT.md](../CONTEXT.md) and the checkpoints in GitHub issues.
- Look for conflicts in the schema, the Roles and the UX now, while they are cheap to fix. Questions about product direction go back to Kasi.

### 2. Build on `dev`

Claude Code.

- Work on a new branch off `origin/dev`, in its own git worktree.
- Write unit, integration and browser-journey tests with the change.
- **Gate before a PR:** `pnpm typecheck`, `pnpm test` and `pnpm build` all pass, with zero failures. [CI](../.github/workflows/ci.yml) runs the same three on every PR.
- Browser journeys are not part of `pnpm test` or CI. Run the ones the change touches with [`verify-datapier`](../.claude/skills/verify-datapier/SKILL.md), and list them in the PR description.
- **Quiet hours:** no commits, pushes, PRs or merges on weekdays from 9:00 AM to 5:00 PM EST. Weekends and holidays are exempt. Finished work waits, uncommitted, until 5:00 PM.

### 3. PR review into `dev`

CI, then Grok Bot.

- Open a PR to `dev`, never to `main`. Merging into `dev` deploys nothing.
- Review it with pstack's `blast-radius`. For a risky change, such as one to the schema, permissions, privacy or how a number is worked out, also run `interrogate`.
- Grok Bot summarizes the scope, the CI status, and any Supabase SQL migrations or breaking changes.
- If the PR adds a file to `supabase/migrations/`, the summary says so, and says whether Kasi must run it before or after the release.
- Never auto-merge. Passing CI is not approval.

### 4. Blind desktop review, before the release

`@DataPier Phase 1 Tester`, on a local build of `dev`.

- Build `dev` and serve it at `http://localhost:4174/datapier/`. Port 4174 keeps it apart from the production mirror on 4173. Record the commit SHA that was built:

  ```bash
  git fetch origin && git switch --detach origin/dev
  pnpm install --frozen-lockfile
  git rev-parse HEAD
  BASE_PATH=/datapier/ pnpm build
  BASE_PATH=/datapier/ pnpm preview --port 4174 --strictPort
  ```

- **The rule:** the handoff carries only the commit SHA, the branch and the target URL. Never a commit message, a PR diff or a changed filename.
- **Desktop viewports only,** in Light and Dark. Phone and mobile are skipped.
- A local build signs in to the same Supabase project as the live app. Only the demo is safe to publish in.
- The review has no script. Each critic has a [mission](./persona-critics-charter.md#the-four-critics), a real job to get done on a realistic dataset, and explores as that person would.
- It also passes work along the chain, from Analyst to Engineer to Executive, to test the [handoffs](./persona-critics-charter.md#cross-persona-handoffs) between roles.
- The report covers friction and how useful the app is for the work, with screenshots, and says which missions, handoffs and datasets were covered.

### 5. Fix loop on `dev`

Claude Code.

- Every P0 and P1 goes back to Claude Code. The fix is a new branch off `origin/dev` and a PR to `dev`, through stages 2 and 3.
- Then build the new `dev` commit and review it blind again. The critic isn't told what was fixed.
- Repeat until the review passes, with no P0 or P1 left. P2s wait for triage.

### 6. Release PR, `dev` to `main`

Kasi, then GitHub Actions.

- Open one `dev -> main` release PR for the whole batch. It names the `dev` SHA that passed the blind review. If `dev` has moved since, review the new commit first.
- It lists every migration in the batch, and whether Kasi must run it before or after the merge. The deploy does not run migrations.
- Wait for Kasi's explicit "merge". Neither passing CI nor a passing review is approval.
- The merge runs [`deploy.yml`](../.github/workflows/deploy.yml), which typechecks, tests, builds and deploys once to [GitHub Pages](https://kasivisu4.github.io/datapier/). The review is already done, so the deploy starts nothing else.

### 7. Triage and next loop

Kasi and Grok Bot sort every finding that is left into one of three:

| Bucket | What goes in it |
| --- | --- |
| Fix now | Bugs, and usability or domain friction with a high impact |
| Next phase | Larger features |
| Won't fix | Everything else, with the reason |

Fix now and Next phase become GitHub issues and feed back into stage 1. Critics recommend; they don't decide.

## pstack

pstack is our standard SDLC workflow. In Claude Code, map its Cursor names as [CLAUDE.md](../CLAUDE.md) says.

| Stage | pstack skills |
| --- | --- |
| 1. Scope, then spec | `sharpen` to make the task deeper, not bigger; `architect` for types, signatures and module structure before code |
| 2. Build on `dev` | `tdd` for tests first; `principle-prove-it-works` for proof that the build does the job |
| 3. PR review into `dev` | `blast-radius` on every PR; `interrogate` for risky changes |
| 5. Fix loop | `principle-fix-root-causes`, then the same skills as stages 2 and 3 |
| Between releases | `maintain-verification-skill` to keep `verify-datapier` true to the app |

Stage 4 uses no pstack skill: the critic follows the [charter](./persona-critics-charter.md) and nothing else. Stages 6 and 7 are decisions for people.

**Kasi's merge gate and the quiet hours override pstack's autonomous merge rules.** Where a pstack skill says to merge on its own, stop and wait for Kasi.

## Product architecture contract: the dual-path query model

> **Planned, not built.** `dev` does not fully implement this yet. It is the contract that new specs follow, not a description of how the app behaves today. The [standing rules](#standing-ux-and-governance-rules) still bind it: the database holds metadata, never rows, and only people publish.

The navigation keeps its three Modes: `Explore`, `Build` and `Brief`.

### Top-down: optimistic, ad hoc

1. A user asks a business question that no pre-built fact table answers.
2. The system discovers the sources registered in the Workspace and assembles a flat Gold table from them in real time.
3. The answer is shown at once, with an **`Unverified`** watermark.
4. The pipeline joins the Engineer evaluation queue, where an Engineer blesses it or fixes it.

### Bottom-up: curated

- Engineers curate `raw -> silver -> gold` assets.
- The Workspace **Datasets** registry holds them, each with its name, layer, grain, freshness, owner and source lineage.
- The registry is a tab or section inside `Build`, and a source picker inside `Explore`. It is not a fourth Mode.

### Reusing a blessed pipeline

Every blessed pipeline has a canonical fingerprint, built from exactly these:

- source table IDs
- normalized Silver cleaning operations
- join key pairs, with their declared cardinality
- the declared grain

| Match with a blessed pipeline | What happens |
| --- | --- |
| Exact fingerprint | No second review. The result carries a **`Verified`** badge |
| Partial | It goes to the Engineer review queue, warm-started with the structural differences from the closest blessed parent |

## Standing UX and governance rules

These hold at every stage.

- **Ben Shneiderman's Eight Golden Rules of Interface Design.** Consistency, universal usability, informative feedback, dialogs that yield closure, error prevention, easy reversal, user control, and low short-term memory load. The [plan](./mvp-1-plan.md#phase-2-standing-ux-design-principles) says what each means here. A screen that breaks one is not done.
- **The Visual Information-Seeking Mantra.** "Overview first, zoom and filter, then details-on-demand."
- **Metadata only in the Supabase database.** It holds specs, layout, definitions, Roles, Versions, Audit events, the comments people write, and their chart cards' settings and filters, never rows. Rows reach Supabase only as files in private storage, and only when a person chooses: the Snapshot of the columns picked in Promote, a source they save to the workspace ([ADR 0005](./adr/0005-several-sources-and-a-datasets-registry.md)), or a Share link. See [ADR 0004](./adr/0004-phase-2-publishing-and-metadata.md#storage).
- **Only people publish.** A Maker submits a Draft, and a Checker approves and publishes it or requests changes. An Agent never does either. One person may be both, and the Sign-off says so. See [ADR 0004](./adr/0004-phase-2-publishing-and-metadata.md#maker-and-checker).

The critics hold the live app to these rules: [Blind UX, Usability & Domain-Critic Agent Charter](./persona-critics-charter.md).
