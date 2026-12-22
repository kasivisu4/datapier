# Predictions train in a local ML runner, called over MCP, with data passed by reference

Status: accepted. The runner is in [`runner/`](../../runner/README.md).

DataPier can train a model on the person's own data to predict one column. Training runs in a separate **ML runner**, a Python MCP server on the same machine. The tab calls it directly over MCP's HTTP transport. MCP messages carry a **reference** to the data (id and content hash), never its rows.

A browser can't give another program the path of a file someone opened. So the tab first writes one snapshot of only the columns needed to the runner's folder, over plain local HTTP beside MCP. The scores come back the same way: a reference, then a file joined to the data by row.

This takes "training a model to predict one column" out of the later list in [ADR 0002](./0002-enrichment-is-a-thin-wrapper.md). That ADR still holds for Enrichment, and its principle holds here too: the modelling belongs to existing libraries in the runner, and DataPier owns the trust around it. The evidence is in the [M1 findings](../m1-ml-runner-findings.md).

## Considered options

- **Train in the browser.** Nothing to install, but it limits which libraries can be used, and leaves no path to a runner elsewhere.
- **The existing relay starts the runner over stdio.** Rejected from reading the code, not from a test. The relay only runs while an agent has started it, so DataPier's own chat and buttons could not train without one. Each agent also starts a relay of its own.
- **Send the rows in MCP messages.** Rejected: it doesn't scale, and it puts data where agents and logs can see it.
- **The tab calls the runner directly** (chosen).

## Consequences

- An outside agent reaches training only through DataPier's own Tools, so its rules on leaking columns and approval always apply.
- The data leaves the browser, though not the computer. The person is told where the copy is and can delete it.
- The runner listens on `127.0.0.1` only, checks Origin and Host, and needs a pairing code.
- The published site needs the browser's permission to reach the runner. Only Chrome has been tested.
- The reference has a `kind`, so a runner on another machine can later use a short-lived link instead of a local id.
- People who only open a shared dashboard need no runner: the scores travel with it.
