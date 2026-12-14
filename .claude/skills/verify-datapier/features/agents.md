# AI agents and the docs page

## Sub-features

- Connect: agents reach the open tab through `mcp/datapier-mcp.mjs`, only while the switch is on. Several at once work.
- See: tiles, columns, Brief and measures. No values from the data until a second switch allows them.
- Change: an agent's changes show above the prompt bar and can be undone. What Question mode protects waits for `Apply`, collected in one list per agent.
- Docs page at `/docs/`: features, every Tool with a search, how to connect, versions.

## How to get to it (user POV)

The menu at the top right: `Let AI agents use this tab (MCP)`, then `Show them values from my data`. `Docs` is in the same menu, and beside it on the start page.

## Driving it with drive.mjs

```bash
node .claude/skills/verify-datapier/drive.mjs agents
```

It passes when both agents connect, hidden values stay hidden, Undo and Apply work, person-only Tools are refused, a reload disconnects, and the docs page fits 1280 and 390 px. `dashboard-read.txt` in the evidence is exactly what an agent reads.

## Gotchas

- The tab turned on last takes over every agent. The check leaves ports alone that already have a server, so an agent the person is using stays connected; with all five taken, it can't run.
- The tab looks for servers every 4 seconds.
- Mosaic logs `Cleared` when a chart is replaced while its query runs. Agents cause that often; the check ignores it.
- The published site reaching `localhost` depends on the browser and can't be checked here.
