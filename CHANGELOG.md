# Changelog

What changed in each version of DataPier. The newest is first, and the docs page shows this file.

Versions are `major.minor.patch`. Until 1.0:

- a new **minor** version can change or remove a Tool, an argument or a shared link's format, and says so under **Changed** or **Removed**;
- a new **patch** version only fixes things.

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
