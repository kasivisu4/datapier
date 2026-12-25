# Changelog

What changed in each version of DataPier. The newest is first, and the docs show this file.

Versions are `major.minor.patch`. Until 1.0:

- a new **minor** version can change or remove a Tool, an argument or a shared link's format, and says so under **Changed** or **Removed**;
- a new **patch** version adds or fixes things, and what worked before still works.

## Unreleased

### Changed

- The start page has a new look: plain type in the Geist font, the four ways to open data as rows between thin rules, and one filled button per step. The ClickHouse steps follow it. The header now says DataBrief, the product's new name; the docs and the rest of the app still say DataPier for now.
- A chart's options open beside the dashboard, not in a window over it: **Data**, **Mark**, **Style** and **Filter**, with the chart changing as you choose. One **Undo** takes back everything done there. To change a chart in words, use the prompt box; **Edit as spec…** is in the chart's ⋯ menu.
- Asked which is highest or lowest, a connected model shows all of them in order and names the winner.
- A share link holds the dashboard's title, takeaways, headings and text. Links made before still open.
- Asked about the future ("what could the default rate be in 2026?"), the chat no longer makes up a projection in SQL. The model runner predicts (see Added); without one, the chat says there is no prediction and how to get one.
- An answer in the chat is no longer described as being on the dashboard.
- With a model connected, the model decides the whole Brief: which column fills each role, and each definition, such as what counts as a default, how the default rate is measured, which date groups loans into months and whether the incomplete latest month is left out. Each comes with the model's reason, and stays assumed until you confirm it. The dashboard is drawn from its choices. The column-name rules draft the Brief only when no model is connected or the model fails, and a note says which. The line that offered the model's choices after the charts were drawn ("These first charts came from fixed rules…") is gone, and so are **Use it** and **Keep mine**. When the model says no column fits a role, or picks a definition that needs a column it left out, that field stays open instead of taking a rule's guess.
- Mosaic, which draws the charts, now comes from a fixed commit of its main branch, the first with ClickHouse support. Nothing on the dashboard changes.

- Charts are no longer blue. Bars are gray and lines indigo, unless you pick another palette (see Added) or gave a chart its own color. Blue used to be the default, so a chart set to blue before now follows the palette until you choose blue again.
- Bars are rounded where their value ends. Gridlines are fainter and run across the page; only sideways bars have upright ones.
### Removed

- The Tools `brief.useDraft` and `brief.keep`: there is no separate draft from the model to take or put away.

### Fixed

- Clicking a bar again works when its tooltip covers it. Before, the click hit the tooltip, so the bar could not be picked again.
- A chart of the default rate over time in an answer, and the line beside that number on the dashboard, now say that newer loans have had less time to default. DataPier says it itself, whatever the model writes.
- The average line of an amount has its unit, "Average $47.59M". Tooltips name what they show ("Grade C", not "x C") and round it.
- An answer's line chart draws every period, where it stopped at 60. Bars still stop there, and now say so.
- Asked for the highest or lowest in a long result, a model is told the true ones. Before, it could name the highest of the few rows it was shown.
- **Stop** ends what a model is working on and puts back anything half done. An answer can be pinned once it is written.
- A message written for the model or by a server is never the answer. A question that has its rows gets an answer in words, and when something doesn't work you read a plain sentence, with the exact reason folded under **Why**.
- "Is it rising?" is answered from your data, as a line over every period. Before, the model was offered only a forecast, and said it couldn't answer. It also reads the latest periods of a long result, not only the first 20 rows.
- An answer could come with a second sentence naming a different winner. That sentence was written before the query ran; it no longer shows under a reply, and models are told not to guess the result in it.
- What you clicked on a chart stays when a filter redraws it: the chart shows all its bars, and a click on another bar replaces the first one.
- After **Clear selection**, clicking the same bar again selects it. Before, the first click did nothing.
- The chat no longer shows the same answer several times when a model repeats a query with a reworded title, and no longer stops at "Checking…" when a model asks again for a result it already had.
- An answer in words could name the wrong winners while its chart was right: when a model took another step after its query, the rows were no longer in front of it. They now stay, every row of a short ranking included. A model that names values from your data without a query is sent back to run one, and if it still doesn't, the reply says so.

### Added

- Predictions. Start the model runner on your computer (`uv run --project runner datapier-runner`), paste the code it prints under **Predictions** in the menu, and ask "what will sales be in the next 3 months?". The new Tool `answer.forecast` lets a connected model name a measure and how far ahead; the runner, an MCP server, works out the numbers. DataPier sends it one number for each month, never rows, and the MCP message only names the saved numbers. It tries simple methods and AutoGluon on your own past, uses the one that was closest (AutoGluon needs 24 periods), and shows the prediction as a dashed line with a hatched range and how far off it was before. The menu says whether the runner is there, what to do when it isn't, and what it keeps on your computer. The default rate is predicted by months since the loan was issued instead of by calendar month, because newer loans have had less time to default.
- Filters that fit their data: a toggle for yes or no, chips for a few values, a searchable list for many, a slider over a small histogram for numbers, presets for dates and a search box for text. In a list beside the charts in Explore, in one line in Brief. A connected model chooses the columns and controls; without one, the column's type does. `layout.filterRail` takes `controls`.
- Choose how much the headline numbers say: **Auto** leaves it to the model, or pick Compact, Standard or Detailed for all of them, or − and + on one. **Reset to AI** hands it back. New Tool: `layout.kpis`.
- Click any part of a chart to select it: a bar, a point, a line, an axis, the legend or the average line. A bar still filters the other charts. With the chart's options open, they go to that part. Tab and the arrow keys work too.
- **Palette**, under Appearance in **Settings**: Minimal, Vibrant, Distinct or Editorial colors for every chart. This browser remembers it. New Tool: `theme.palette`, so you can also ask for one. `look.hue` takes `palette`, now the default, for a chart that follows it.
- Click a bar and it stands out while the others step back, so you can see what the rest of the dashboard is filtered by.
- The dashboard has a title, a one-line takeaway and how recent its data is.
- Headings, text and notes between the charts, under **Add**. Text takes lists, tick boxes, bold and links. A **Note** is only for you: it is never in a share link, and **Use on dashboard** turns it into text. New Tools: `block.heading`, `block.text`, `layout.header`.
- A chart can have a takeaway under its title (`chart.takeaway`), ⓘ with the definitions behind it, and a source line that opens those with the query. **Ask about this**, the pencil and a ⋯ menu show when you point at a chart.
- Words an AI writes on the dashboard are marked **Suggested** until you accept or edit them, and say **Written for all rows** while a filter is on.
- Models that predict something for each row. Ask "predict which loans will default", or click **Predict…** on the dashboard. A setup opens over the charts: what is predicted and exactly what that means, the columns to use, those left out and why, which rows are learned from, and the kind of model: **Automatic** lets AutoGluon train several and uses their mix only when it is clearly better than the simple model, **Simple** is one regression. A connected AI can prepare it (`model.propose`) and read how it went (`model.status`); only you can start it (`model.start`). Columns that define the outcome can't be used, and one that almost gives the answer away is left out until you tick it. For loans it predicts the chance of being in default 6, 12, 18 or 24 months after being issued, learned from loans of every age, so it can say something about new loans too. State and other columns that can stand in for who the borrower is start unticked, and training waits until you confirm what counts as a default. A strip under the header follows the training, then says whether the model is better than its best single column, and shows five groups from the lowest to the highest predicted chance beside what happened, on months it never saw. The default rate by month says under the chart why newer months look lower.
- ClickHouse is a source on the start page, beside files, links and samples. Choose **ClickHouse**. The connect step is filled in from the last connection, and an error keeps you on that step. Then an explorer lists the server's databases, tables and columns, with rows and sizes where ClickHouse keeps them. **Search** finds any of them. Clicking a table writes `SELECT * FROM database.table`. **Preview** shows the query's first 100 rows, read on the server, before anything is copied. **Open in ClickHouse Play** opens the server's own query page. The settings menu still changes or forgets the connection.
- Open a ClickHouse query **live**: choose **Open live** under the query on the start page. Nothing is copied; every chart, number, Check and answer is a read-only query on your server, so a table of any size works, and cross-filters, the SQL panel and the model's answers work as on a file. The header says **● Live** and the row count, or **Loaded** for data in the browser. To share a Live dashboard, copy its rows into the browser first from the **● Live** badge. Live gives the same numbers as copying: missing values, dates before 1970, Enum columns, medians, quarterly dates, date selections and number labels match, and answers can't call `url()` or other table functions that reach past the server.
- Copy the rows of a query from your own ClickHouse into the browser. Connect in the settings menu under **ClickHouse**, then write a query on the start page and choose **Copy into the browser**: at most a million rows unless you change it, and the dashboard says "First 1,000,000 of 40,213,551 rows" when there are more. Every query only reads. The password stays in the tab unless you ask to remember it, and never goes into the Logs, a share link or a model. The docs say what the ClickHouse admin must allow.
- Open a public Hugging Face dataset from its page, such as `huggingface.co/datasets/scikit-learn/adult-census-income`. If it has several parts, such as train and test, you pick one. Only the rows you ask for are downloaded, a million at most unless you change it, and the dashboard says "First 1,000,000 of 16,558,052 rows" when it shows only some.
- `data.open` takes a Hugging Face dataset's page too, with an optional `part`, such as `default/test`.
- Three Hugging Face datasets to try on the start page: census income, California housing and complaints about US banks.
- A bar chart can be drawn as a list: a row for each category with its value, how many rows it has and a bar, and a tick box that selects it on every other chart. Choose **List** in the chart editor, or ask for one in words; the model decides when a list helps. `chart.update` and `chart.create` take it as `look.as: "list"`. A share link keeps it.
- Each headline number says how it compares with all rows while a chart selects some: a total as its share ("26.4% of 56,371"), a rate or an average as how far it moved ("▲ 0.07 pts vs 5.58% for all rows").
- A line under the headline numbers always says which rows the dashboard shows, such as "14,910 of 56,371 rows (26.4%) · addr state CA, TX", with **Clear selection**.
- Every reply from a model says how long it took and how many tokens it used, beside **Prompt**, such as "21 s · 5,585 tokens". Its tooltip splits the tokens sent from those in replies. If the model server doesn't report tokens, only the time is shown.
- A model that thinks before it answers, such as Qwen or DeepSeek, shows it: each reply has a folded **Thinking** section with how long it took, and the Logs show the thinking on every model call, drafting the Brief and planning an answer included. Thinking from `reasoning_content`, `reasoning` or `<think>` tags is kept out of the answer, so it is never read as JSON, a Brief change or SQL. A model that doesn't think shows nothing. Like the rest of the Logs, it stays in memory and is never in a share link.

### Changed

- Requests to the model are streamed, so DataPier can tell how long it thought. If a server refuses, it falls back to one plain request.
- The selection chip at the top and the tip under the charts are gone: the line under the headline numbers says both.

## 0.2.1 — 2026-12-14

### Added

- `data.open`: an agent can open a data file from a link. If a dashboard is already open, you are asked first.
- A dark theme. It follows your computer unless you choose Light or Dark in the menu, and the docs follow along.

- Scales, as in Observable Plot: linear, square root or log for each axis, a range you set, and color schemes such as Tableau 10, Viridis and Blues.
- Bars and dots can be colored by a number, from low to high.
- The chart editor's Spec tab shows the chart's own short spec. Change the text and choose Apply. The longer Mosaic spec is beside it.
- "make it green" and "no grid lines" work without a model.

### Changed

- The chart editor's tabs are Prompt, Axes & color, Filter, Marks and Spec. Each axis has its column, scale, range and name in one box, and so does color.
- A chart spec keeps its scales under `scales`. `look.scale` still works.
- Zooming in on one chart now shows the same part on every chart, in the numbers on top and in answers. A "Zoomed to" label says so, and its ✕ goes back out. A shared link saved while zoomed in opens this way too.
- Charts have calmer colors, square bars that are no longer so thick, and plain grid lines.
- The docs are a full site with search and a dark mode, made from the code: explanations sit beside what they explain, and lists are the app's own.

### Fixed

- Line charts and histograms no longer offer a Labels setting that did nothing.
- A model or an agent that may not see values from your data is no longer told what an answer was filtered by.
- A line chart left with a single point, such as one month, shows it as a dot instead of looking empty.
- Stacked bars show their groups in the same order in every bar, the legend's.
- A model or an agent is no longer told that the Brief's view has as many rows as the file. The view can leave some out, such as a month that isn't complete.

## 0.2.0 — 2026-12-14

### Added

- MCP: Claude and other AI agents can read and change the dashboard you have open. It is off until you turn it on.
- A docs page with every feature and every Tool an AI can use, made from the code itself.
- A free-form dashboard: every chart has its own place and size, and empty spaces can be filled.
- A chart editor with a live picture, every kind of chart, columns, style, notes and filters.
- Parquet, JSON and JSON Lines files, and links to files on GitHub, Google Sheets and others.
- Share links, zooming into dates and number ranges, and a spec editor.

### Changed

- Charts load at once by fixed rules. The model's choices come after, as a suggestion.
- Whole numbers in a year column are read as dates, and rates are averaged instead of totalled.
- `layout.arrange` places charts on a grid: a row can hold charts stacked under each other.

### Fixed

- A cloud model that may not see values from your data no longer gets them through errors, filters, zooms or query column names.

## 0.1.0 — 2026-11-27

### Added

- The first version: load a CSV file, settle what its numbers mean in the Brief, and get a linked dashboard.
- Prompts, with or without a model, where every action is a Tool that can be undone.
