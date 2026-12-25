# Style guidelines

How DataPier looks, moves and speaks on screen. Every UI phase in the [MVP plan](./mvp-1-plan.md) follows this. The [wireframes](./wireframes/) say what goes where; where a color or size differs, this file wins.

**The idea:** a quiet screen, lively under the hand, with people visible behind the numbers.

## Color

One set of colors for the whole app, each named once in `src/index.css`.

| Use | Light | Dark |
| --- | --- | --- |
| Brief's reading canvas | `#FFFFFF` | `#0E0E10` |
| Explore and Build canvas | `#FAFAF9` | `#0E0E10` |
| Cards, prompt box | `#FFFFFF` | `#18181B` |
| Rail, the user's chat bubble | `#F4F4F5` | `#18181B` |
| Hover on a surface | `#ECECEE` | `#232327` |
| Hairline borders | `#E4E4E7` | `#2C2C30` |
| Text, main buttons | `#18181B` | `#ECECEE` |
| Text on main buttons | `#FFFFFF` | `#18181B` |
| Secondary text | `#63636B` | `#A1A1AA` |
| Selection, brushing, focus rings | `#2563EB` | `#60A5FA` |
| The mark and the name only: indigo / ink | `#4F46E5` / `#18181B` | `#6366F1` / `#F4F4F5` |
| Verified | `#15803D` | `#4ADE80` |
| Warning, out of date | `#B45309` | `#FBBF24` |
| Blocking error | `#DC2626` | `#F87171` |
| A headline number moved up / down | `#257A46` / `#C43234` | `#5BD288` / `#E77B7C` |

- **Controls have no color.** Main buttons are solid ink. Links and actions are ink too, underlined on hover, or always when they sit inside a sentence.
- **Blue means "selected here", and nothing else.** Not links, badges or decoration. Inside a chart, the palette says what is selected.
- **Green is a small tick and its line of text,** or a headline number's ▲ and its change. Never a banner, button or background.
- **Color never carries meaning alone.** A word or icon always goes with it.
- **Charts take their colors from the palette** (see Charts below), never from this table.
- **Contrast:** at least 4.5:1 for text, and 3:1 for chart marks and focus rings, in both themes. The palette colors that fall short are listed under Charts.

**Moving from today's colors:** keep the names in `src/index.css` and replace the cool slate values. Then remove the `.start` theme's own colors and fonts, and its teal.

## Charts

### Palettes

Each person picks one of four, under **Appearance** in Settings. It changes every chart at once and is remembered in their browser, like the theme. Screens show only these names.

| Palette | Feels like | Main, light / dark | Selected, light / dark | Muted, light / dark |
| --- | --- | --- | --- | --- |
| **Minimal** (default) | Calm grays; indigo for lines and what is selected | `#3F3F46` / `#A1A1AA` | `#4F46E5` / `#818CF8` | `#D4D4D8` / `#3F3F46` |
| **Vibrant** | Bright and saturated | `oklch(0.646 0.222 41.116)` / `oklch(0.488 0.243 264.376)` | `oklch(0.398 0.07 227.392)` / `oklch(0.696 0.17 162.48)` | `oklch(0.89 0.03 41.116)` / `oklch(0.3 0.05 264.376)` |
| **Distinct** | Far apart, for many groups | `#4269D0` / `#6E92F2` | `#FF725C` / `#FF8570` | `#CBD5F0` / `#2B3759` |
| **Editorial** | Warm, like a printed report | `#C46345` / `#DF8163` | `#9A3F24` / `#F4A58B` | `#E8CEC5` / `#4E342C` |

- **The values live in `src/index.css`,** once each, as `--chart-*`: `primary`, `line`, `selected`, `muted`, `1` to `8`, `grid` and `ref-line`. In Tailwind they are `bg-chart-1` and so on. Never write a chart color anywhere else.
- **Groups take 1 to 8 in order,** and a ninth is never made up. The first four are the palette's own; 5 to 8 were picked by measuring, to stay apart from the rest, also for color-blind readers.
- **A color chosen for one chart stays,** whatever the palette.
- **A legend or label always goes with groups.** Some of the agreed colors are paler than 3:1: in light, Vibrant 4, Distinct 2, 3, 4 and its selected color, and Editorial 4; in dark, Vibrant's main color, which is also its 1. `theme.test.ts` lists them and fails on any other.

### Marks

- **Bars are rounded 3px where their value ends,** and square where they start. In a stack only the outermost piece is rounded, and bars under 8px wide stay square. The bar still stops exactly at its value.
- **Gridlines are hairlines across the page,** 7% ink. Sideways bars get upright ones instead, just as faint, because their values run that way.
- **Click a bar and the others step back** to the muted color; the clicked one takes the selected color. Nothing disappears. Where color means something, as with groups or a color chosen by hand, the others fade and keep their color.
- **Lines the data is compared with,** such as the average, are dashed, in secondary text color.

## Type

- **Geist** for everything people read; **Geist Mono** for SQL and identifiers.
- **Aligned digits** (`tabular-nums`) on every number: headline figures, axes, tables and counts.

| Use | Size |
| --- | --- |
| Headline number | 24–28px, semibold, tracking -0.02em |
| Dashboard title | 20px, semibold |
| Section heading | 16px, semibold |
| Chat text | 15px, line height 1.55 |
| Controls, card titles, tables | 13px |
| Labels, trust line, source badge | 12px |
| Tiny badges only | 11px, never smaller |

### Brief

A page read from a chair, or on a shared screen, so everything a step larger:

| Use | Brief | Presenting | Phone |
| --- | --- | --- | --- |
| Dashboard title | 32px | 40px | 26px |
| Takeaway under it | 18px | 20px | 16px |
| Section heading | 22px | 22px | 22px |
| Text | 16px | 16px | 16px |
| Card title | 16px | 16px | 16px |
| Headline number | 34px | 40px | 28px |

48px of margin around the page, 28px beside the answers and 16px on a phone. A takeaway has an ink rule on its left. A number is never cut short: with less room, fewer cards share a row.

## Layout

- **Rail:** 240px, folding to 56px of icons. **Top bar:** 48–52px, at most three things in it.
- **Hairlines and space, not boxes in boxes.** Cards have 16–20px of padding. Only the prompt box, menus and dialogs have a shadow, and it is soft.

| Screen | What shows before a click |
| --- | --- |
| Brief | The dashboard at full width, and a prompt box. The first question opens the answers beside or below it, never over it |
| An answer | A few words, one chart, one trust line, two or three follow-ups |
| Dashboard | The header, then blocks grouped under headings |
| Chart card | Title, optional takeaway, chart, one-line source badge |
| Build | One job per tab. Rows, definitions and flags stay together on the review tab, because the engineer compares them |

## Dashboards

A dashboard reads like a short report: a headline, sections, and a sentence where a chart needs one. Mosaic and Observable Plot still draw every chart; this is the layer around them.

### Header

- **Left:** the title, with a one-line takeaway under it.
- **Under that, one quiet line:** who verified it, "Data through Dec 20", and the version.
- **Right:** avatars of people viewing now (four at most, then "+3"), then Ask, Share, Export and Focus. Icons with labels on hover; only one may be a solid button.
- Viewers appear on published products only. The verifier stands apart from them, beside the ✓, so being online never looks like approval.

### Blocks

Blocks sit on the same grid as charts and are moved, resized and removed the same way.

| Block | Looks like | Use it for |
| --- | --- | --- |
| Heading | 16px text over a hairline, full width, no card | Grouping charts into sections |
| Text | Plain text on the canvas; a callout adds a thin ink line on the left | Takeaways, methods, help |
| Headline number | Big number, change, what it is compared with, small trend line | The three or four figures that matter |
| Control bar | Date range buttons, segment pills and Reset, in one row | The few filters people use most |

- **Notes and text are one block with two states.** A scratch note has a dashed border and says "Note". "Use on dashboard" turns it into text. Only text is ever published.
- **A change is colored by its direction, not by whether it is good news.** ▲ and the change beside it are a soft green, ▼ and its change a soft red (good and bad mixed 80/20 with secondary text), even where a rise is bad, like defaults. The baseline after "vs", the number itself, its name and the card stay as they are.
- **Selected controls are blue,** like any selection.

### Chart cards

From top to bottom:

1. **Title,** with an optional one-line takeaway under it.
2. **ⓘ** beside the title: what the number means in plain words, from its confirmed definition. An assumed one says "assumed".
3. **The chart.** Label lines and bars directly where they fit, and use a legend only when they don't. The tooltip gives the name, the exact value and the unit.
4. **Source badge,** one quiet line.

On hover or keyboard focus, four quiet icons appear at the top right: Ask about this, Edit, Comment, and More, after the name of the part that is selected, if one is. They take no space when hidden, and are always shown on touch screens.

### Written takeaways

A sentence can go out of date while its chart moves on.

- One written by AI is marked "Suggested" until a person accepts it.
- With a filter on, it adds "Written for all data".
- When new data arrives, the engineer is asked to check each one before publishing.

## Signing in

The first screen, before Explore, Build or Brief. One centered column: the mark, one sentence on what DataPier does, the sign-in buttons, and one quiet line saying what is saved to the account and that data stays in the browser until it is promoted or shared. Someone new with no invitation then names their **workspace**, and nothing else. On screen, workspace always means the team; Explore, Build and Brief go by their names.

## Chat

### Starting

Brief opens on the dashboard, with the prompt box under it and **three starter questions** over the box. On a published product they come from its reviewed questions; on your own data, the model suggests them. Clicking one asks it. The first question opens the answers in their own panel, and the box moves there.

### Asking and reading

- **Column:** centered, 760px at most.
- **Question:** a soft gray bubble with the person's avatar.
- **Answer:** plain text on the canvas beside the DataPier mark. One or two sentences first, then the chart, the trust line and follow-ups.
- **Steps:** folded into "▸ Worked on Lending Portfolio · SQL".
- **Prompt box:** rounded and floating at the bottom, with `+` on the left and a round ink send button on the right.
- **In Explore:** the same prompt box, but answers become charts to pin or edit. The chat stays closed until asked for.

## People

Every person has an avatar, so it is clear who asked, who checked and who replied.

- **Where:** questions, the trust line ("Verified by Priya N."), People and versions, threads and @mentions.
- **Photo or initials:** a photo the person has chosen, or else their initials on a color picked from their account ID. The color stays the same everywhere, even if the name changes.
- **Photos are stored with the workspace,** not loaded from Google or GitHub, so reading a page tells no outside site.
- **Everyone is signed in,** so everyone has a name and an avatar. Until the name has loaded, a plain gray "You" badge.
- **Someone who has left** keeps their name and initials on what they verified.
- **Sizes:** 28px in chat, 24px in lists and threads, 18px in the trust line. Always round, with the name beside it or in its label.
- **The assistant is never a person.** It uses the DataPier mark. The mark never appears in a "Verified by" line.
- **Roles** are written as words, Viewer, Analyst, Engineer or Owner, never as a color or an icon alone.
- **A public product says so:** the word "Public" stands beside the version in its header, for everyone who opens it.

| Initials color | Background | Text |
| --- | --- | --- |
| Violet | `#EDE9FE` | `#5B21B6` |
| Pink | `#FCE7F3` | `#9D174D` |
| Plum | `#FAE8FF` | `#86198F` |
| Indigo | `#E0E7FF` | `#3730A3` |
| Stone | `#E7E5E4` | `#44403C` |
| Clay | `#F3E3DA` | `#7C3A1D` |
| Sea | `#CFFAFE` | `#155E75` |
| Olive | `#ECEBD3` | `#4D4A16` |

The same pairs work in both themes. Green, amber and red are left out, because they already mean something.

## Motion

Movement shows that something is happening or where something went. Nothing bounces.

| Moment | What moves | Time |
| --- | --- | --- |
| Hover on chips, cards and buttons | Background or border shifts one step | 120ms |
| Menus, folding, tabs | Fade and short slide | 150–180ms |
| Answer text | Streams in as it is written | As it arrives |
| "Worked on…" while a query runs | A soft shimmer, which stops when the query ends | 1.5s loop |
| Charts being filtered | Marks move to their new values, using `src/ui/smooth.ts` | As today |
| New notification | An ink dot fades in on the bell; no shaking | 150ms |

- Ease out, always.
- **The trust line appears only when the answer is finished.** A half-written answer never looks verified.
- With "reduce motion" on, movement becomes a plain change, and the shimmer becomes the word "Working…".

### Liveness between people

From phase 3c, working together should feel as immediate as Slack, only quieter.

- **Presence:** a small dot on the avatar of someone who is online, solid ink for active and hollow for away. It isn't green, because green means Verified. Shown in threads and People and versions, never on the trust line.
- **Reactions:** 👍, 👀 and ✅ on a comment, one click each, with a count. A ✅ is only a reaction; it never verifies anything.
- **Instant replies:** a reply or reaction appears at once, and is saved behind the scenes. If saving fails, it stays with "Not sent · Try again".
- **New version:** a small toast, "Lending Portfolio v4 is published · Open", which fades after a few seconds and stays in the bell. The page being read never changes until the person opens the new version.

## Keyboard

| Key | Does |
| --- | --- |
| Enter | Send. Shift+Enter starts a new line |
| Esc | One step back: a menu, the selected chart, the answers, presenting or Settings |
| ← → | Presenting: the chart before or after. On a selected part of a chart: the one beside it |
| `/` | Go to the prompt box, unless you are typing |

Everything clickable can be reached with Tab and shows a blue focus ring.

## Before a screen is done

- [ ] Checked in light and dark, at 1440×900; Brief also at phone width
- [ ] Contrast measured, chart colors included
- [ ] Charts checked in all four palettes
- [ ] No color outside the tables above, apart from chart colors
- [ ] Nothing more on screen than the layout table allows
- [ ] Works by keyboard and with "reduce motion" on
- [ ] Grok has reviewed full-page screenshots
