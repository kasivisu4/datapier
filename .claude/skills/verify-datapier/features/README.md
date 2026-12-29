# DataPier verification map

What a person can do in DataPier, and how to prove each still works. Read this first, then the matching file.

## Baseline preconditions

- `node .claude/skills/verify-datapier/drive.mjs doctor` passes.
- Every command starts from a fresh dashboard of the sample loans, with no model connected, signed in as a test account. Nothing carries over between runs.

## Driving conventions

- Commands are literal and run from the repo root. `drive.mjs` below means `node .claude/skills/verify-datapier/drive.mjs`.
- Find things by the words on screen, never by position.

## Proof and skip reporting

- Keep the evidence folder each command prints, and look at its pictures.
- If a path can't be reached, report the command and what was missing. Don't report it as verified by another path.

## Features

- [Load data](./load-data.md): files from the computer and links, and what is refused.
- [Several sources](./sources.md): opening files side by side, combining them, and the workspace's datasets.
- [Chart editor](./chart-editor.md): each chart's own X, Y, color, calculation, notes and filter, and adding a chart.
- [Zoom](./zoom.md): a year into months, a month into days, a histogram bar into narrower ones, and back.
- [Chart options](./chart-options.md): Chart, Values, Scale, Show, Sort and Labels in each chart's menu.
- [Arranging charts](./arrange.md): pulling edges to resize, and dragging charts into place.
- [Spec editor](./spec-editor.md): edit a chart's spec and see it redrawn.
- [Accounts and people](./people.md): sign in, workspaces, saved work, invitations and roles.
- [Share links](./share.md): make a link, open it as someone else, delete it.
- [Prompts without a model](./prompts.md): changing a chart by typing.
- [AI agents](./agents.md): Claude and others over MCP.
- [The docs site](./docs.md): every page, search, and the pictures in it.
- [Workspaces, words and saved work](./workspaces.md): Brief, Build and Explore, headings and notes, Focus mode, a reload.
- [Undo and hidden tiles](./undo-and-hide.md): hiding a chart, bringing it back, undoing a change.

Not mapped yet: questions answered by a model, clicking a chart to filter the others (ticking a list is in [Chart options](./chart-options.md); the headline numbers' "vs all rows" lines are not), the SQL tab, confirming Brief fields.
