# AI agents

## Sub-features

- Connect: agents reach the open tab through `mcp/datapier-mcp.mjs`, only while the switch is on. Several at once work.
- See: tiles, columns, Brief and measures. No values from the data until a second switch allows them.
- Change: an agent's changes show above the prompt bar and can be undone. What Question mode protects waits for `Apply`, collected in one list per agent.
- Open: `data_open` opens a link at once when no file is open. Otherwise a card asks, with `Replace and open` and `Keep this one`.

## How to get to it (user POV)

The menu at the top right: `Let AI agents use this tab (MCP)`, then `Show them values from my data`.

## Driving it with drive.mjs

```bash
node .claude/skills/verify-datapier/drive.mjs agents
```

It passes when both agents connect, hidden values stay hidden, a zoom narrows the dashboard to the rows the CSV has for it, Undo and Apply work, person-only Tools are refused, a reload disconnects, and links open, fail and wait as they should. The check serves its own files to link to. `dashboard-read.txt` in the evidence is exactly what an agent reads.

## Gotchas

- A tab the person has on at `localhost` sees the check's own agents, and turns itself off when they move to the check's tab. A tab on the published site is refused by them, so it stays connected.
- The tab turned on last takes over every agent. The check leaves ports alone that already have a server, so an agent the person is using stays connected; with all five taken, it can't run.
- The tab looks for servers every 4 seconds.
- Mosaic logs `Cleared` when a chart is replaced while its query runs. Agents cause that often; the check ignores it.
- The published site reaching `localhost` depends on the browser and can't be checked here.
