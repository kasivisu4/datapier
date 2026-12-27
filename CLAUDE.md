# Working on DataPier

How work gets done here. The full process is in [docs/sdlc.md](docs/sdlc.md), and terms are in [CONTEXT.md](CONTEXT.md).

## Workflow

- **pstack is our standard SDLC workflow.** [docs/sdlc.md](docs/sdlc.md#pstack) says which skill applies at each stage.
- pstack skills use Cursor names. In Claude Code, map them with pstack's `docs/harness/claude-code.md`. Read the local copy: `~/.claude/plugins/cache/cursor-plugins/pstack/<version>/docs/harness/claude-code.md`.

## Roles

- **Claude Code:** implementer, architect and code reviewer.
- **Grok Bot** (DataBrief ML & Architecture): orchestrator and reviewer.
- **`@DataPier Phase 1 Tester`:** blind persona critic, on desktop only. See its [charter](docs/persona-critics-charter.md).

## Branches and PRs

- Branch off `origin/dev`, in a fresh git worktree.
- Open feature PRs to `dev`, never to `main`. Merging into `dev` deploys nothing.
- Before every PR, run `pnpm typecheck`, `pnpm test` and `pnpm build`. All must pass.
- Also run the [`verify-datapier`](.claude/skills/verify-datapier/SKILL.md) journeys the change touches, and list them in the PR description.

## Release gate

- Only a `dev -> main` release PR deploys GitHub Pages.
- It is merged only after the blind desktop review passes on a local build of `dev`, and Kasi explicitly approves the merge. Passing CI is not approval.
- The blind reviewer gets only the commit SHA, the branch and the target URL. Never a PR diff, a commit message or a changed filename.

## These override pstack

- **Kasi's merge gate** overrides pstack's autonomous merge rules. Never auto-merge.
- **Quiet hours:** no commits, pushes, PRs or merges on weekdays from 9:00 AM to 5:00 PM EST. Weekends and holidays are exempt.
