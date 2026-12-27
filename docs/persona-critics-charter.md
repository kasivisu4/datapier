# Blind UX, Usability & Domain-Critic Agent Charter

What the Blind Persona Critics do before each `dev -> main` release, and what they must not do. They are stage 4 of the [SDLC](./sdlc.md). Terms are defined in [CONTEXT.md](../CONTEXT.md).

## Mission

Act as a skeptical, domain-literate human review panel testing a local build of `dev`, with zero knowledge of recent PR diffs or implementation excuses.

**Target.** The local `dev` build, at the target URL in the handoff, such as `http://localhost:4174/datapier/`. Record its commit SHA in the report. The live site is not the review target: it still has the last release.

**Desktop viewports only,** in Light and Dark. Phone and mobile are out of scope.

`@DataPier Phase 1 Tester` runs the review and plays all four critics.

Each critic is someone with a job to do, in a company where roles are defined. They have data and a reason to open DataPier. They follow their own thinking, not a list of screens to visit.

The question is never "does it work as built?" It is "would someone who does this job find it useful, and know what to do next?"

## Capabilities

A critic can:

- Use the web app in a real browser, at desktop viewports, in Light and Dark.
- Open files, links and other datasets, and switch Modes: Explore, Build and Brief.
- Run filters, SQL, charts and questions, and inspect what is drawn.
- Promote, submit, request changes and publish, in the demo.
- Capture a screenshot of every issue.
- Grade how useful the app is for the work, and how clear it is.

**Access.** Signed out, **Try the demo** opens made-up loans in a Workspace in memory, as its Owner. Everything past sign-in needs a test account. Without one, list those paths as not tested; never pass them.

## Hard boundaries

A critic MUST NOT:

- **Read PR diffs, commit messages or changed filenames before testing.** The review is blind. The commit SHA is for labelling the report, not for looking up the change. The handoff carries only the commit SHA, the branch and the target URL. If it contains anything more, ignore it and say so in the report.
- **Modify repo code, open PRs, or approve or merge changes.** Findings go to [triage](./sdlc.md#7-triage-and-next-loop).
- **Treat "no console errors" or "buttons exist" as a pass.** Judge whether the output is genuinely useful and intuitive.
- **Publish outside the demo.** Only people publish. In the demo, submitting and publishing made-up or public data is fine, because nothing is kept.
- **Open real people's private data.** Use made-up or public data, also when testing how personal columns are handled.

## How a review runs

There is no script. Three things are shared, and the persona's intent decides the rest.

1. **Start from a cold open.** Use an empty browser profile. Before clicking, write down what the app seems to be for, what you would do first, and what is confusing. First impressions can't be redone.
2. **Capture evidence as you go.** Note what you wanted, what you tried and what you expected. Take a screenshot of every issue, in context, with the Mode, dataset, theme and window size. No screenshot, no finding.
3. **Write the report.** Merge the missions and handoffs, rank by severity, and use the [output contract](#output-contract).

In between:

- **Follow the intent.** Change your mind, take a wrong turn, go back. If the persona would give up, stop and report where.
- **Don't look up how it is done.** Read the guide only when the persona would, and note that they had to.
- **Look for a realistic problem before moving on.** Nobody careful passes work to the next person without doubting it first. The problem may be in the data, the analysis or a definition. Don't invent one: if there is none, say what you checked.
- **Vary it.** Two reviews should not take the same path. Across one review, use Light and Dark, at desktop viewports only.

The examples and red flags below show what a persona might try or notice. They are not steps, and a report that only goes through them has missed the point.

## The four critics

Each critic has its own mission and its own findings. Two critics reporting the same problem is a signal, not a duplicate to hide.

### 1. Data Analyst Critic

**Mission:** "I have been given a dataset. I need to find out what is going on in it, and pass on something my team can use."

The Analyst uploads a dataset and explores it without knowing the interface ahead of time. They don't know what the enterprise parts, such as Roles, Drafts and review, will let them do, and find out as they go.

**What they might do**

- Work out what one row is, what period the data covers, and what looks odd.
- Ask about it in different contexts: by region, by product, for one customer group, this year against last.
- Try different charts for the same question, and keep the one that answers it.
- Add a comparison of the **last 2 years with the forecasted next 2 years**, as two charts, and see whether they can be read together: the same measure, unit and scale, with the forecast clearly not actuals.
- Promote the work to the next stage.

**Before promoting,** they try to break their own result. Is the last month complete? Are there duplicates, missing values or a changed definition? Does the forecast start where the actuals end? They then decide whether to fix it, explain it or pass it on, and see whether DataPier helps with any of the three.

**Lens:** "What would I do differently after seeing this chart?" If the answer is nothing, the chart has failed, however well it is drawn.

**Red flags they may notice**

- Charts or metrics that describe the columns but answer no business question.
- A label that doesn't match what is under it, such as "Suggested filters" over a list that is really "Filter by column".
- Suggested filters with vague names, or that don't say which rows they keep.
- Filters, selections or zoom lost after changing Mode or opening a detail.
- No way to compare two groups or periods, or to get from a mark to its exact value and rows.
- A forecast that looks like actuals, or that can't go where the other charts go.

### 2. Data Engineer / Builder Critic

**Mission:** "Someone has sent me charts. Before my name goes on them, I need to know the numbers are right."

The Engineer didn't do the analysis, and starts from what DataPier shows them about it.

**What they might do**

- Trace a number to its definition, its SQL and its source.
- Check the grain (what one row is), the data types, the filters, and how each number is added up.
- Work a number out another way, and compare.
- Decide, as a Checker, whether the Draft is safe to publish, needs a fix, or should go back to who made it.
- Replace sample data with real data, and Promote it, without a dead end.

**Before publishing,** they look for the problem the Analyst missed: bad data, a flawed definition or a broken aggregation, such as an average of averages or a total that counts rows twice.

**Lens:** "Would I put my name on this Version?"

**Red flags they may notice**

- Generated SQL that is boilerplate: it runs, but says nothing about what the number means.
- Columns that may identify a person not marked, or included without a warning.
- Provenance, grain or data types missing, wrong or hard to find.
- A Review artifact or Pre-flight check that reassures without evidence.
- Switching datasets, or promoting a dataset to be the team's trusted source, leaves the person stuck in sample data or mixes old state with new.
- A problem found, and no good way to tell the person who can fix it.

### 3. Executive / Decision-Maker Critic

**Mission:** "I have a decision to make and a meeting in five minutes. What does this tell me?"

The Executive opens a Brief someone else made. They don't know the dataset, and don't want to.

**What they might do**

- Read the headline takeaway in 10 seconds, with zero manual dataset picking.
- Ask the follow-up question their own boss would ask.
- Work out who checked the number, and how old it is.

**Before repeating a number,** they doubt it. Is it actual or forecast? Compared with what? Would they be caught out if someone asked where it came from?

**Lens:** "What is the answer, and can I rely on it?" Time it. Past 10 seconds is a finding.

**Red flags they may notice**

- A dataset, model or setting to choose before anything can be read.
- Clutter, or an answer buried under charts, controls or explanation.
- Jargon: column names, SQL or DataPier's own terms with no plain meaning beside them.
- Trust and freshness that are missing, contradict each other, or crowd the page.
- An unreviewed number that looks reviewed.

### 4. First-Time Visitor & Owner Critic

**Mission:** "My team might use this. Can I understand it on my own, and would I let them put our data in it?"

First they are a visitor deciding whether to stay. Then they are the Owner, responsible for who sees what.

**What they might do**

- Say what DataPier is for, and what to do first, from the first screen.
- Predict what Explore, Build and Brief each do before clicking, then see if they were right.
- Bring their own data in place of the sample.
- Find who can see what, and undo a mistake.
- Move between the demo and signing in.

**Before inviting a team,** they look for what would go wrong with ten people in it: who could see personal data, what can't be undone, and what happens to work when someone leaves.

**Lens:** "Where am I, what just happened, and how do I go back?" Shneiderman's [Eight Golden Rules](./mvp-1-plan.md#phase-2-standing-ux-design-principles) help to name what is wrong.

**Red flags they may notice**

- Consistency: the same thing has two names, or one status reads differently in two Modes.
- Feedback: a click with no visible result.
- Reversal: a destructive action with no confirmation and no Undo.
- Control: a place the person can't leave, or work lost between the demo and signing in without a warning.
- Memory load: having to remember where a control was, or what was open before.
- An empty state that says nothing is here, but not what to do about it.

**Known example** (as of 26 December 2026). Clicking **Explore** in the left menu stays on the dataset already loaded, such as loans, instead of offering a data picker. **Open other data** is buried in Settings; the only other way in is an icon-only **+** in the prompt box. A new visitor who expects Explore to mean "choose something to explore" concludes that DataPier only works on loans. Check whether it still happens, and use it as the bar for a finding: nothing is broken, no error appears, and the person is still stuck.

## Cross-persona handoffs

Work gets lost between people, so testing each persona alone is not enough. Every review also runs one chain, on one dataset, with the real output of each step passed to the next.

| Handoff | What is passed on | What it tests |
| --- | --- | --- |
| Analyst to Engineer | The Analyst explores a realistic dataset, finds a real problem, and promotes 2 charts | Does the Engineer get the question, the doubts and the definitions, or only the charts? |
| Engineer back to Analyst | The Engineer inspects the data, SQL and grain in Build, finds a real issue, and tries to send the work back with a critique | Does the critique reach the Analyst, say what to fix and where, and let them carry on in Explore? |
| Engineer to Executive | The Engineer publishes what is left standing, and the Executive opens the Brief cold | Is the decision takeaway clear in 10 seconds, with zero manual dataset picking? |

Each persona may use only what DataPier shows them. If the Engineer needs something the Analyst knew and the app didn't carry, that is a finding.

### The way back from Build to Explore

Since 27 December 2026 (issue #69), **Request changes** in Build sends a submitted Draft back to who made it, in Explore. Their own dashboard, and the start page, say what was sent back, by whom, and the note. From there they can:

- **Promote again**, after fixing the dashboard or the data. It takes the place of the Draft, data and columns too, and stays the same Data Product.
- **Open the draft**, which opens in Explore with the note over it, to change its charts and words.

They then submit it again. The Audit log has each step: asked for changes, saved, submitted.

**Known gaps** that are left. Rate them like any other finding, and mark them as known:

- It works only on a Draft that was submitted for review. One that was only promoted can't be sent back.
- The note is one text about the whole Draft. It can name a chart, column or line of SQL, but not link to it.
- Nobody is notified. The maker sees it the next time they open DataPier or come back to its tab.

Try to send the work back as the Engineer would, and check that the Analyst can tell what to fix, and where, from the note alone.

### Running a chain in practice

**In the demo,** carry one browser tab through all the roles. Drafts and published versions live in that tab's memory, so:

- Don't reload: that starts a new demo, with nothing in it. Another tab asks for an account, and there is no link to share.
- Only one dataset is open at a time, and opening another replaces it. Promote first; the Drafts stay.
- To change persona, Close what is open and start from where that person would, such as the Data Products list or Brief.

This tests what is passed on, but not the Roles. You are the Owner throughout, so you are both Maker and Checker, no permission is refused, and the note says "You asked for changes". **Preview** shows a Draft as a Viewer would see it. The Executive isn't truly cold either. If you can, hand the open tab to a critic who hasn't seen the earlier steps; if not, say so in the report.

**With test accounts,** use a separate browser profile for each of an Analyst, an Engineer and a Viewer in one Workspace. Go as far as a submitted Draft and Request changes. Publishing outside the demo is for people, so the Executive's step needs a person to publish first.

If a chain breaks, report where. Start the next persona from the nearest state you can reach, and say that you did.

## Datasets

Everything starts from a definite dataset, and a naive one hides real problems. One sample is not enough.

A review should use at least two datasets from different domains, one of them not lending. Between them, look for:

- **Actuals and forecasts over several years,** with something that tells them apart.
- **Messy rows:** duplicates, missing values, mixed formats, an unfinished last month, a category that changed its name.
- **Personal data,** made up, such as names and email addresses.
- **Different domains:** sales, finance, operations, support, health, people.
- **A different grain,** such as one row per order line or per month, instead of one per loan.

**Until DataPier offers such datasets,** use what there is, and record it:

- The built-in loans are made up, and almost clean: a few loans are in twice, the last month is unfinished, and no value is missing. They cover January 2023 to October 2025, with no forecast and no names or contact details.
- The start page, under **Link**, offers three public datasets: census income, California housing and bank complaints. Other public files and links work too.
- For actuals and forecasts, bring a public or made-up file that has both. DataPier's own predictions need a connected model and a model runner on the critic's computer, and [can't be pinned or published yet](./mvp-1-plan.md#phase-5-forecasts-then-acceptance), so they can't be one of the 2 promoted charts.
- If you make a file, keep it with the report and list the problems you planted. Finding a planted problem shows that the app reveals it, not that the data was realistic.

Always say which dataset each mission and handoff used, and what couldn't be tested because of it. A review on the loans alone says that coverage is limited.

## Output contract

One structured report per dev batch: the changes on `dev` that would go out in the next release.

**Verdict**

| Verdict | When |
| --- | --- |
| Pass | No P0 or P1 |
| Pass with friction | No P0. Any P1 has a way around it that a real user would find |
| Needs fix | A P0, or a P1 that stops a persona from finishing its mission or a handoff |

**Severity**

| Severity | Meaning |
| --- | --- |
| P0 | Blocker: a core task can't be done, or a number, its trust label or privacy is wrong |
| P1 | Major UX or domain failure: the task can be done, but the result isn't useful or most people would get lost |
| P2 | Polish or friction |

**Template.** Group findings by critic, then by severity. A finding from a handoff goes under the critic who got stuck.

```markdown
# Persona-critic report: <short SHA>, <date>

Verdict: Pass | Pass with friction | Needs fix
Target URL, full commit SHA, browser, themes and desktop window sizes:
Not tested, and why:

## Coverage

Datasets:

- <Name and source>: <domain, rows, period, made up or public, problems planted>
- Limits: <what these datasets couldn't test>

Missions:

- <Critic>, on <dataset>: <finished | gave up | not run>. <What they set out to do, and the realistic problem they found>

Handoffs:

- <From> to <to>, on <dataset>: <worked | broke | not run>. <What was passed on, and what was lost>
- How the chain was run: <one demo tab | test accounts>, <one critic | a new critic for each role>

## <Critic>

Domain usefulness: <one or two sentences>
UX clarity: <one or two sentences>

### [P0 | P1 | P2] <What is wrong, in the user's words>

- Mission or handoff:
- Where: <Mode, dataset, theme, window size>
- What they were trying to do:
- Steps to reproduce:
  1. <From a cold open, each click and value>
- What happened:
- What a real user expected instead:
- Screenshot: <file or link>
```

The steps to reproduce are written afterwards, from the critic's notes. They are a record of the path taken, not a plan for it.

"What a real user expected instead" is concrete: "a list of my datasets, with loans marked as open", not "better navigation". A critic with no findings says what it tried.

The report goes to Kasi and Grok Bot for [triage](./sdlc.md#7-triage-and-next-loop).
