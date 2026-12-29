# Changelog

What changed in each version of DataPier. The newest is first, and the docs show this file.

Versions are `major.minor.patch`. Until 1.0:

- a new **minor** version can change or remove a Tool, an argument or a shared link's format, and says so under **Changed** or **Removed**;
- a new **patch** version adds or fixes things, and what worked before still works.

## Unreleased

### Added

- **Build has three tabs.** **Verdict & Gates** says whether the data is ready to stand behind. **Pipeline & Sources** shows how it was made, with the rows, the match of each lookup and the SQL of each step. **Schema & Governance** has every column, the review and the chart specs.
- **Data sources sits beside Explore.** Add files, see how they match, combine them, and keep a filter whose column is still there. A lookup says its match rate, the rows it would add, and a few of the keys that repeat. One click keeps one row for each key, or shows the rows that found nothing. After they are one table, **Keep some rows** and **Choose its columns, or trim spaces** change the dashboard at once. A looked-up column can be filtered to **(blank)**.
- **Several sources in one dashboard.** Open more than one file, then use **Data sources** in Explore to add the rows of one to another, or look up its columns by a key. DataPier says how many rows went in, came out and found no match, and refuses a lookup whose key is repeated, since it would count rows twice.
- **A Datasets tab in Build.** Clean each source step by step, see how the open data was made with the SQL of each step, and keep raw or cleaned sources in your workspace. Your workspace's datasets are listed with their layer, grain, owner and what they were made from. Viewers see only the data of published versions.
- **Your open sources come back after a reload,** with the steps and the combined table. A source that is a dataset of your workspace is read from there again when this browser didn't keep it, and nothing else is put in its place.
- **Filter and trim a combined table.** The `source.addPostStep` and `source.dropPostStep` Tools keep some rows by a column of any source, choose the output columns, and take white space off the ends of text. Only a person can use them. The same steps are in **Data sources** and in **Pipeline & Sources**.
- **For whoever runs DataPier with Supabase:** run `supabase/migrations/20261228230000_datasets_registry.sql` before you release this version.
- **Download a chart or its rows.** **Download PNG** and **Download CSV** on every chart, and **Download rows (CSV)** in the dashboard's ⋯ menu. Columns that may say who someone is are never in them, text that a spreadsheet would run as a formula is defused, and a Viewer can't take a Data Product's rows. The Tools are `export.png` and `export.csv`; only a person can use them.
- **What's running**, folded under the dashboard in Explore as well as Brief: for each chart its settings, its query, the rows it reads, the rows it comes back with and how long that takes now.
- **Table charts show shares.** A table of one group and one number has a bar for each group's share beside the exact number, the rows behind it, and how many of them have a value. A group where under half do is marked **<50% measured** beside its number.
- **Control bar block.** In the dashboard's ⋯ menu, **Add** a control bar: date range buttons, segment pills and **Reset** in one row, setting the same filters as the ones beside the charts. The Tool is `block.controls`. It needs the migration `20261228000000_control_bar.sql` on the Supabase project before release.
- **Headline numbers say what they moved from.** Under a filter on the date, each is compared with the period of the same length just before. With no filter, the latest month that can be judged is compared with the month before. Under other filters it is compared with all rows, as before.
- **Filters in the address.** The page address holds the dashboard's filters, so a link reopens the same view, for another reader of a published Data Product too. It holds the filters only, never rows. Filters on columns that may say who someone is, or that hold IDs, stay out, and the page says so.
- **Discussion.** A Data Product and each of its charts can have threads, with replies, in Explore, Build and Brief. A thread started on a draft is only for who may open that draft. The Tools are `discussion.open` and `discussion.comment`; only a person can use them. A comment never verifies anything.
- **Chart cards.** A comment can carry a chart: a live one, stamped with the product, version, filters, and Verified or Draft. It stays on its version when a newer one is published, and says so if the version is withdrawn. A card keeps the chart's settings and filters, never its rows, and opens with the reader's own access.
- **@mentions** of the people in your workspace.
- **A notification bell** for mentions, replies, drafts promoted to Build and new versions, which updates without a reload.
- **Who is viewing now**, in the header of a published Data Product. Only the workspace's members see it, and it isn't recorded. A dot by a person's avatar says they are online.
- **Shared measures.** An Engineer defines a number once for the workspace, such as a late rate, in Build under **Review**, and any dashboard can use it: as a headline number, in charts and in questions. DataPier names the Data Products that use a measure before anyone changes or deletes it. Each version keeps the measure as it was, so a published number never changes by itself.
- **Data contracts.** An Engineer says in Build what a Data Product's data has to be like: its columns and their kinds, how much may be missing, the key that is different on every row, the least and most rows, and how new it is. DataPier suggests one from the data. It is checked on every refresh, on submitting and again on publishing, and each break is an error under **Flags**.
- **Refresh data.** On a published Data Product, an Engineer clicks **Refresh data…** to read its link or ClickHouse query again, after seeing it, or gives a new file. DataPier makes a draft of the next version with the same charts, questions and definitions, runs the checks, the data contract and the reviewed questions, and shows what differs from the published version. A missing column stops it, and nothing is stored. A person still publishes it. The Tool is `product.refresh`.
- **Expiry dates.** An Engineer can say until when a Data Product is current, when publishing it or later in Build. The data contract suggests a day. After it, Brief says **Out of date** in the list, over the dashboard and beside every answer.
- **Flags.** An open error keeps a draft from being published. DataPier raises them itself for rows left out that no confirmed definition explains (over 5% is an error, less is a warning), rows the cleaning query repeats (over 1% is an error), a column that misses 10 points more than in the last version, and a reviewed question that no longer runs. An Engineer can raise one too. A model can suggest flags, marked as such, and those never stop a version.
- **Override, with a note.** An Owner can publish over an error by writing why. Readers see the note with the version, and the audit log records that it was done.
- **A cleaning query**, if you want one, in Build under **Review**: a `SELECT` over the file whose rows the charts then use. DataPier shows how many rows are left after each step, and **Show the rows left out** opens them in SQL.
- **Definitions are compared with the last published version.** One that was confirmed and hasn't changed stays confirmed. Only new and changed ones ask you to **Confirm** or **Flag**.
- **Send a question to Build.** When an answer in Brief isn't what a reader needed, **Send to Build** puts the question in front of the engineers. Their reply comes back to the reader who asked, with a chart when they kept one, and that becomes a reviewed question. Reviewed questions run again on each new version.
- **What is new since your last visit**, over a published dashboard: "Version 3 since your last visit", and what changed.
- **Require a different reviewer**, a setting for Owners under **Workspace**. With it on, whoever submitted or changed a draft can't approve it.
- **The compliance packet** of a version, as JSON or as a page to print or save as PDF: its review, definitions, flags and overrides, and sign-off.
- **Request changes sends a draft back to Explore.** Who made it sees the note over their own dashboard, and either opens the draft there, or fixes the dashboard or its data and clicks **Promote again…**. That takes the place of the draft, so it stays the same Data Product. If someone else changed the draft meanwhile, it isn't overwritten.
- **Checks look for an ID that is nearly one per row**, such as a `ticket_id` with 175 different ones in 180 rows, and mark it as worth a look with up to five that repeat. IDs of something else, such as a `customer_id` on many rows, are left alone.
- **Checks look for unexpected negative values** in amounts, counts and durations, and mark a few of them as worth a look. A check that fails or warns shows up to five of its rows, and **Open in SQL** shows them all.
- **Accounts and workspaces.** Everyone signs in first, with GitHub or Google, and is in a workspace: one you name, or one you were invited to. An Owner invites people by email in **Settings**, under **Workspace**, and gives each a role: Viewer, Analyst, Engineer or Owner. A Viewer has no **Build**. Your name at the foot of the menu goes to your other workspaces, and signs you out.
- **Try the demo**, on the sign-in screen: made-up data in a workspace of your own, without an account. Nothing you do there is uploaded or kept, and signing in always asks before the demo ends.
- **Your account keeps your dashboard**, without its data: open the same file on another computer and it comes back. Rows, results, statistics, SQL and questions stay in the browser. **Clear saved work** removes it from both.
- **Promote a dashboard to a Data Product.** In Explore, **Promote** makes a draft in your workspace from the columns, charts, text and questions you tick. It shows what is uploaded and who can read it before anything leaves the browser. Columns that may say who someone is start unticked.
- **Drafts.** They are in the menu, under **Data Products**. Open one to change it, submit it for review, or delete it with its data; your own work comes back when you close it.
- **What stays published.** In Settings, an Owner withdraws a version, deletes its data for good, or lets anyone who signs in read a Data Product, after typing its name. Each step says first what readers will see, or lose.
- **The audit log**, for Owners: who did what in the workspace, and when. An Owner can also delete the workspace.
- **Read in Brief.** Brief lists what the workspace has published. A dashboard opens with the name and picture of who verified it, and the questions kept with it answer without a model. A link to it opens for the people who may read it.
- **Brief, in the menu, opens the published version** of the data you have open, when there is one, not your own unverified copy.
- **How far to trust a number**, in one line under the dashboard and every answer: who verified it, that nobody reviewed the answer, or that it is a draft. Click it for what is behind it.
- **Submit for review.** A draft is submitted before it can be published, with a note on what is new if you like. DataPier makes a review of it that nobody can edit: which columns are in it and which were left out, what changed since the last version, the SQL of every chart and question, and what may be wrong. It says first what is uploaded and who can read it.
- **Approve & Publish, or Request changes.** An Engineer checks a draft in Build: its definitions, the words on it, and each question with its SQL and result. **Preview** shows it as a Viewer will see it. They publish it, or send it back with a note. One line says what is published and to whom. Published under the Engineer's name, a version never changes.
- **A sign-off for every version**: who submitted it, who approved it and when, whether that was the same person, the note, and fingerprints of the data and the SQL. It stays when a version's data is deleted.
- **Questions kept for readers.** Ask one in Brief while a draft is open, and keep its answer. Every one has to be checked before publishing.
- **The next version**, on the same data or on new data with the same charts, questions and definitions. Readers see no change until it is published.
- **From your workspace**, on the start page: what is published, and ClickHouse servers an Engineer listed. Only a server's name and address are kept.
- **Text on a chart.** Put a few words on the plot from the **Mark** tab, and drag them where they fit. The arrow keys move them too. A model or agent can add them with `chart.annotate` (`kind: "text"`). They can't hold numbers, like every note.

### Changed

- **Some drafts that could be published before are now stopped**: one with over 5% of its rows left out by nothing anyone confirmed, and one with a reviewed question that doesn't run. Confirm the definition, fix it, or have an Owner override it.
- In Build, a definition's **Check** is now **Confirm**.
- A deploy no longer calls a webhook to start a review. The review now happens on `dev`, before a release.
- Opening a share link needs signing in, with any account. Links made before still open.
- **An answer is a spec, not SQL.** Asked a question, a connected model or an agent now says what to work out (which number, by what, for which rows), and DataPier writes the SQL with the definitions in your Brief. The answer shows both, side by side. Pinned, it is a chart like any other: click it, filter it, zoom it, edit it. The Tool `answer.show` takes `spec`, whose `filter` names the rows (`[]` for all). `sql` still works, for what a spec can't say, such as a running total; `chart` goes with it and may be left out.
- A chart spec can show a count or a sum as a **share of the total**: `share: "total"` on the value. "What share of defaulted loans is grade E?" uses it.
- A model's spec that would give a wrong number under a right title is refused, with what to write instead: an average of a measure that is a total, a title that says share over a plain count, and a share by a column that is filtered to some of its values.
- The ends of a filter's range (`min`, `max` in `filter.set` and `answer.show`) may be numbers as well as text. Held to text, a small model wrote broken ones.
- Answers and tiles written as SQL say that they can't be part of a Data Product, which is coming. Answers pinned before this stay as they were.
- **Edit as spec** and the **Spec** tab in Build show the SQL written from the spec. The query behind a chart now has every row of it, where it stopped at 50.
- **Suggested filters** beside the charts are now slices of your data to click, such as a region in the latest year or late payments with a high amount. Each sets two filters or more at once, as one **Undo** step, and a second click takes off just those. They come from the groups and definitions in the data pack and your Brief, such as which places make a region. DataPier itself knows no places and no words for trouble: the lending pack says which US states are the East Coast and which statuses mean late. A connected model fills the gaps, and can propose groups for a column nobody grouped, which **Review suggestions** can save to the Brief (`brief.groupings`). With neither, you get plain slices that work on any data: common values, the highest quarter of a number, the latest period. **Review suggestions** is where you confirm, rename, change, remove or add one. Once one is confirmed, readers see only confirmed ones, and they go along in a share link. The filters in use are at the top. Filters for one column at a time are below, under **Filter by column**: the columns your dashboard uses come first, nothing moves while you are using the list, and columns you pick under **Choose** stay as you chose them.
- DataPier has a new mark, a pier running out to the horizon, in the app, the docs and the browser tab. In the menu the name is written in two colors, with "Data to decisions" under it, and the mark stands for both when the menu is folded. The start page opens with "Where data teams and decision-makers meet". The menu is 40px wider.
- **Brief** is the dashboard, with the full width and larger type. Your first question opens the answers beside it. Drag the line between them, or fold them with **Hide answers** or Esc. On a narrow screen they open below the dashboard. They never cover a chart. Folded, the box to ask in floats over the bottom of the dashboard, and before the first question it sits in the middle of the answers with the questions to start with.
- A chart's options open beside the dashboard, not in a window over it: **Data**, **Mark**, **Style** and **Filter**, with the chart changing as you choose. One **Undo** takes back everything done there. To change a chart in words, use the prompt box; **Edit as spec…** is in the chart's ⋯ menu.
- **Settings** is at the bottom of the menu on the left and unfolds into its sections, each on one page: model, data, ClickHouse, privacy, appearance, AI agents, sharing and logs. The menu at the top right is gone.
- Headline numbers are compared with all rows under any filter, not only while a chart is clicked. **?** beside each opens what it means, its formula, which rows are in it, what to watch out for and, in Explore, its SQL. Months too new to judge, or not over yet, are dashed. The ▲ or ▼ and the change beside it are a soft green going up and a soft red going down; the number itself stays ink.
- Three workspaces replace the row of tabs and **View as**. A menu on the left goes to **Brief** (read the dashboard, ask about it), **Build** (Review, Schema, SQL, Spec) and **Explore** (the dashboard), and folds to icons. The Summary and Profile tabs are now **Review** and **Schema**. The Brief beside the dashboard is now called **Definitions**. Theme is in the menu, and **Share** is at the top of the dashboard.
- Explore shows the charts and little else. One line over the numbers says how far to trust them, and what is selected when something is. The definitions open from it, and what was a row of buttons is in one **⋯** menu. Select a chart and where its numbers come from shows on the right: the file and its rows, the definitions behind it and the query. How to move or zoom it shows when you point at it. The question mode is in **Settings**.
- Build opens on **Review**: the dataset and what it feeds, how many rows are in the file and in the charts, the definitions, and what needs a look. **Show the rows left out** and **Open in SQL** open the query behind each. **Schema** also has the columns the numbers use, to change or confirm. Privacy is in **Settings**, under **Where your data goes**.
- The Tool `layout.setPersona` is now `layout.openWorkspace`, with `workspace`: `brief`, `build` or `explore`.
- The prompt box is the same everywhere: it grows with what you type, Shift+Enter starts a new line, and **+** opens other data from a file, a link or ClickHouse.
- Asked which is highest or lowest, a connected model shows all of them in order and names the winner.
- A share link holds the dashboard's title, takeaways, headings and text. Links made before still open.
- The start page is now part of Explore, with the menu on the left. **Your data** has three cards: **File**, **Link** and **Your own ClickHouse**. A file can be dropped anywhere on it, the examples are inside **Link**, and the sample is one line under the cards. Brief and Build open once there is data. The docs are linked from **Settings**.
- One set of colors and one font for the whole app: neutral grays and Geist, in light and dark. The start page no longer has its own. Buttons and links are ink; blue marks only what is selected or has the keyboard's focus, which now shows on everything you can reach with Tab.
- Asked about the future ("what could the default rate be in 2026?"), the chat no longer makes up a projection in SQL. The model runner predicts (see Added); without one, the chat says there is no prediction and how to get one.
- An answer in the chat is no longer described as being on the dashboard.
- With a model connected, the model decides the whole Brief: which column fills each role, and each definition, such as what counts as a default, how the default rate is measured, which date groups loans into months and whether the incomplete latest month is left out. Each comes with the model's reason, and stays assumed until you confirm it. The dashboard is drawn from its choices. The column-name rules draft the Brief only when no model is connected or the model fails, and a note says which. The line that offered the model's choices after the charts were drawn ("These first charts came from fixed rules…") is gone, and so are **Use it** and **Keep mine**. When the model says no column fits a role, or picks a definition that needs a column it left out, that field stays open instead of taking a rule's guess.
- Mosaic, which draws the charts, now comes from a fixed commit of its main branch, the first with ClickHouse support. Nothing on the dashboard changes.

- Charts are no longer blue. Bars are gray and lines indigo, unless you pick another palette (see Added) or gave a chart its own color. Blue used to be the default, so a chart set to blue before now follows the palette until you choose blue again.
- Bars are rounded where their value ends. Gridlines are fainter and run across the page; only sideways bars have upright ones.

### Removed

- In Build: the prompt box, the folded strip of definitions, the sentences under **In short**, and two example queries that were always refused.
- The Tools `brief.useDraft` and `brief.keep`: there is no separate draft from the model to take or put away.

### Fixed

- **Build shows personal data.** **Schema** and **Review** mark each column that may say who someone is (**PII**), and in a draft or a version name the ones left out when it was promoted. Such a column is no longer the main category or measure unless someone chooses it.
- **Build counts different values exactly** on data below 100,000 rows, so **Schema** and the checks agree: 180 different ticket IDs are 180, not 175. On larger data the number is an estimate, and says so with `~`.
- **When the model fails, the reply says what to do**, such as "The model isn't loaded in LM Studio. Load it or pick another model.", with **Retry** under it. The server's own words are under **Why**. A model that isn't loaded is no longer asked again in a reply format LM Studio refuses, which hid the real reason, and a server that takes neither JSON format is asked in words.
- **The first dashboard is about what the data is about.** With no model connected, the main measure is money, a duration or another amount that is filled in, such as `mrr_usd` or `resolution_hours`, before a score only some rows have, such as `nps_score`.
- After adding a chart, the reply no longer says that the same chart was already on the dashboard, or that the new one has to be checked.
- **Settings** says **Model: none connected** under **Where your data goes** when there is none, not the address it looked at.
- An answer pinned to the dashboard says **Filtered** and by what while the dashboard's filters narrow it, in Brief too.
- **"Failed to fetch" says what to try.** When DataPier's site can't reach a model server on your own computer, the model settings now say where Chrome lets you allow it (**Local network** or **Apps on device**), and that Chrome managed by a company may block it altogether.
- **Charts of a rate.** "A bar chart comparing churn rate by plan tier" works: the average of a true/false column is how often it is true, as a percent, and its total is how many are true. Rows where it isn't known are left out. Both are in a chart's options too. For a ratio no column holds, a model or an agent can give `chart.create` `sql` instead of `spec`. When a chart can't be drawn, the reason is in plainer words.
- **Brief's questions and answers are its own.** They no longer show what was asked in Explore, nor does the model see it. "Break that down by region" is about the last answer in Brief, and keeps its number. What an AI agent does still shows in both.
- **A question in Brief no longer filters the whole dashboard.** The rows it names narrow only its answer, which says **Only in this answer**. Asked to filter the dashboard itself, DataPier says it changes every chart and number, and waits for your click.
- **A chart left out of a Data Product stays out.** Charts unticked in **Promote**, and charts that need a column that was left out, came back when the draft was opened, in Build and in Brief. The review then listed charts the draft doesn't have, so **Submit for review** always said "the review isn't of what is in the draft". Drafts that were stuck on this can be submitted now.
- Build, Brief and the line on trust count the same assumed definitions. Before, each left out some that another counted.
- A published version says Published in Build, never Draft, and nothing in it can be changed until you click **Edit in a new version**.
- Promote no longer says your data goes to Supabase in a copy of DataPier that isn't connected to one. There, the draft stays in the tab.
- Opening a share link needs an account in the database too, not only on screen.
- A share link could be made from an open Data Product through Settings. It is refused now: a Data Product has a link of its own.
- The note that newer months look lower because their loans are new shows only while they are lower. Before, it stayed under a flat line, such as 100% in every month with only charged-off loans.
- Making a chart taller or shorter no longer upsets it or the one beside it. A color legend stays inside its card, clear of the axis title. A title on two lines no longer sets one plot lower than its neighbour's. The chart beside the one being resized keeps its size, names down the side of a chart no longer touch when it is short, and the hint under a histogram is not cut off mid-word.
- Filters picked quickly one after another are all kept. Before, the second click could replace the first. The filters in force are now in the line under Explore's headline numbers, so the filters and charts no longer move down when the first one is set.
- Charts with no rows left by the filters say so, instead of staying blank.
- A column holding `NaN` or infinity no longer breaks its charts and numbers: those values count as missing. Totals above 9 quadrillion show, instead of loading forever.
- A file with column names but no rows is refused with the reason, and so is a text file that isn't UTF-8, with how to save it again.
- In **Edit as spec**, a mistake made right after a change was applied shows its error again.
- The **Predict…** window is no longer partly covered by the filters.
- On a phone, the **Draft** menu and what a chart's numbers mean no longer run off the screen.
- Clicking a bar again works when its tooltip covers it. Before, the click hit the tooltip, so the bar could not be picked again.
- A chart of the default rate over time in an answer, and the line beside that number on the dashboard, now say that newer loans have had less time to default. DataPier says it itself, whatever the model writes.
- The row count beside the file name and on each chart is the number of rows the charts use, "56,371 of 57,282 rows", so it agrees with the numbers under it.
- The average line of an amount has its unit, "Average $47.59M". Tooltips name what they show ("Grade C", not "x C") and round it.
- An answer's line chart draws every period, where it stopped at 60. Bars still stop there, and now say so.
- Asked for the highest or lowest in a long result, a model is told the true ones. Before, it could name the highest of the few rows it was shown.
- **Stop** ends what a model is working on and puts back anything half done. An answer can be pinned once it is written.
- **Show: 25** on a chart with only a few bars no longer turns it sideways.
- With no model connected, a suggested question opens the model settings.
- A message written for the model or by a server is never the answer. A question that has its rows gets an answer in words, and when something doesn't work you read a plain sentence, with the exact reason folded under **Why**.
- "Is it rising?" is answered from your data, as a line over every period. Before, the model was offered only a forecast, and said it couldn't answer. It also reads the latest periods of a long result, not only the first 20 rows.
- **Ask about this** keeps what you selected on the dashboard. It shows over the prompt box, and answers read only those rows.
- A reply you read in Brief stays closed when you go to Explore after **Pin**.
- Dates under an answer's chart no longer run into each other.
- An answer could come with a second sentence naming a different winner. That sentence was written before the query ran; it no longer shows under a reply, and models are told not to guess the result in it.
- What you clicked on a chart stays when a filter redraws it: the chart shows all its bars, and a click on another bar replaces the first one.
- After **Clear selection**, clicking the same bar again selects it. Before, the first click did nothing.
- The chat no longer shows the same answer several times when a model repeats a query with a reworded title, and no longer stops at "Checking…" when a model asks again for a result it already had.
- An answer in words could name the wrong winners while its chart was right: when a model took another step after its query, the rows were no longer in front of it. They now stay, every row of a short ranking included. A model that names values from your data without a query is sent back to run one, and if it still doesn't, the reply says so.

### Added

- Explore starts with one line instead of two: the file, **Draft**, and any check that failed. Click **Draft** for the assumed definitions, the questions, the checks and the rows used. The headline numbers are less than half as tall, with the trend beside the number; point at one for − and +. Brief is as it was.
- **Full screen**, beside **Share** in Explore, puts the menus away and leaves the dashboard. It was **Focus** in the ⋯ menu. Charts in Explore are shorter, so more of them fit; a height you chose stays, and Brief is as it was.
- **Expand this chart**, in Explore and Brief, shows one chart full screen, drawn again at that size. **Exit full screen** or Esc puts it back; nothing on the dashboard moves, and it isn't undone or shared. In Explore, chart cards now read like Brief's: larger titles, more room, the takeaway beside a rule, and badges only when you point at or select a chart. The line with the file and its rows is off the cards: it is in the pane on the right, with the definitions and the query, once a chart is selected.
- Filters that fit their data: a toggle for yes or no, chips for a few values, a searchable list for many, a slider over a small histogram for numbers, presets for dates and a search box for text. In a list beside the charts in Explore, in one line in Brief. Hidden in Explore, they fold to a **Filters** button on the line between the numbers and the charts, with how many are on, and the charts get the full width. A connected model chooses the columns and controls; without one, the column's type does. `layout.filterRail` takes `controls`.
- Choose how much the headline numbers say: **Auto** leaves it to the model, or pick Compact (with its line by month) or Detailed for all of them, or − and + on one. **Reset to AI** hands it back. New Tool: `layout.kpis`.
- Click any part of a chart to select it: a bar, a point, a line, an axis, the legend or the average line. A bar still filters the other charts. With the chart's options open, they go to that part. Tab and the arrow keys work too.
- **Present** in Brief puts everything away but the dashboard, in type for a shared screen. ← and → light up one chart at a time; Esc leaves.
- **Palette**, under Appearance in **Settings**: Minimal, Vibrant, Distinct or Editorial colors for every chart. This browser remembers it. New Tool: `theme.palette`, so you can also ask for one. `look.hue` takes `palette`, now the default, for a chart that follows it.
- Click a bar and it stands out while the others step back, so you can see what the rest of the dashboard is filtered by.
- Questions in **Brief**. Type one and read a short answer with one chart. The words appear as the model writes them. **Worked on** opens the steps, the SQL and what the model was sent. Every answer says **Draft — not verified**, how many definitions are only assumed, and how recent the data is. The model suggests what to ask next. **Pin** keeps an answer's chart on the dashboard. It reads well on a phone.
- Your work is saved in this browser as you go, and a reload brings it all back: the data, the definitions, the dashboard with its undo history, the conversation and your SQL. Data over 15 million cells or 200 MB isn't copied; open the file again and the rest comes back. Live ClickHouse work comes back after you connect. Passwords and links are never saved. **Clear saved work** in **Settings** removes it.
- The dashboard in Brief is a page to read: headline numbers with their trend by month, filters, the charts, and **What's running** with the queries. Nothing there moves or edits a chart; that is in Explore. A connected model chooses which columns the filters list, or you do. New Tool: `layout.filterRail`.
- The dashboard has a title, a one-line takeaway and how recent its data is.
- Headings, text and notes between the charts, under **Add**. Text takes lists, tick boxes, bold and links. A **Note** is only for you: it is never in a share link, and **Use on dashboard** turns it into text. New Tools: `block.heading`, `block.text`, `layout.header`.
- A chart can have a takeaway under its title (`chart.takeaway`), ⓘ with the definitions behind it, and a source line that opens those with the query. **Ask about this**, the pencil and a ⋯ menu show when you point at a chart.
- Words an AI writes on the dashboard are marked **Suggested** until you accept or edit them. While a filter or a selection is on, an AI's takeaway gives way to a line worked out from the rows on screen, with no model, and comes back when you clear it. A chart nobody wrote about has such a line all the time, with or without a model. Takeaways you wrote, edited or accepted never change.
- **Focus** puts every menu away, for thinking or for sharing your screen. Trust labels stay. Esc leaves. New Tools: `layout.focus`, `layout.openAnswers`, `layout.openSettings`.
- Predictions. Start the model runner on your computer (`uv run --project runner datapier-runner`), paste the code it prints under **Predictions** in **Settings**, and ask "what will sales be in the next 3 months?". The new Tool `answer.forecast` lets a connected model name a measure and how far ahead; the runner, an MCP server, works out the numbers. DataPier sends it one number for each month, never rows, and the MCP message only names the saved numbers. It tries simple methods and AutoGluon on your own past, uses the one that was closest (AutoGluon needs 24 periods), and shows the prediction as a dashed line with a hatched range and how far off it was before. The menu says whether the runner is there, what to do when it isn't, and what it keeps on your computer. The default rate is predicted by months since the loan was issued instead of by calendar month, because newer loans have had less time to default.
- Models that predict something for each row. Ask "predict which loans will default", or click **Predict…** on the dashboard. A setup opens over the charts: what is predicted and exactly what that means, the columns to use, those left out and why, which rows are learned from, and the kind of model: **Automatic** lets AutoGluon train several and uses their mix only when it is clearly better than the simple model, **Simple** is one regression. A connected AI can prepare it (`model.propose`) and read how it went (`model.status`); only you can start it (`model.start`). Columns that define the outcome can't be used, and one that almost gives the answer away is left out until you tick it. For loans it predicts the chance of being in default 6, 12, 18 or 24 months after being issued, learned from loans of every age, so it can say something about new loans too. State and other columns that can stand in for who the borrower is start unticked, and training waits until you confirm what counts as a default. A strip under the header follows the training, then says whether the model is better than its best single column, and shows five groups from the lowest to the highest predicted chance beside what happened, on months it never saw. The default rate by month says under the chart why newer months look lower.
- ClickHouse is a source on the start page, beside files, links and samples. Choose **ClickHouse**. The connect step is filled in from the last connection, and an error keeps you on that step. Then an explorer lists the server's databases, tables and columns, with rows and sizes where ClickHouse keeps them. **Search** finds any of them. Clicking a table writes `SELECT * FROM database.table`. **Preview** shows the query's first 100 rows, read on the server, before anything is copied. **Open in ClickHouse Play** opens the server's own query page. **Settings** still changes or forgets the connection.
- Open a ClickHouse query **live**: choose **Open live** under the query on the start page. Nothing is copied; every chart, number, Check and answer is a read-only query on your server, so a table of any size works, and cross-filters, the SQL panel and the model's answers work as on a file. The header says **● Live** and the row count, or **Loaded** for data in the browser. To share a Live dashboard, copy its rows into the browser first from the **● Live** badge. Live gives the same numbers as copying: missing values, dates before 1970, Enum columns, medians, quarterly dates, date selections and number labels match, and answers can't call `url()` or other table functions that reach past the server.
- Copy the rows of a query from your own ClickHouse into the browser. Connect in **Settings** under **ClickHouse**, then write a query on the start page and choose **Copy into the browser**: at most a million rows unless you change it, and the dashboard says "First 1,000,000 of 40,213,551 rows" when there are more. Every query only reads. The password stays in the tab unless you ask to remember it, and never goes into the Logs, a share link or a model. The docs say what the ClickHouse admin must allow.
- Open a public Hugging Face dataset from its page, such as `huggingface.co/datasets/scikit-learn/adult-census-income`. If it has several parts, such as train and test, you pick one. Only the rows you ask for are downloaded, a million at most unless you change it, and the dashboard says "First 1,000,000 of 16,558,052 rows" when it shows only some.
- `data.open` takes a Hugging Face dataset's page too, with an optional `part`, such as `default/test`.
- Three Hugging Face datasets to try on the start page: census income, California housing and complaints about US banks.
- A bar chart can be drawn as a list: a row for each category with its value, how many rows it has and a bar, and a tick box that selects it on every other chart. Choose **List** under **Mark** in the chart's options, or ask for one in words; the model decides when a list helps. `chart.update` and `chart.create` take it as `look.as: "list"`. A share link keeps it.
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
