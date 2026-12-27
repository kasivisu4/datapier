# Cross-filtering on 1 and 10 million rows

2026-12-27. Times are in milliseconds. **The 100 ms target is met only for a bar that was clicked before, and by the median of a new click at 1 million rows on the threaded engine. It is not met otherwise.** The published site runs the single-threaded engine.

## Until the other charts have redrawn

### 1 million rows

| Gesture | Samples | Threaded p50 | p95 | Single-threaded p50 | p95 |
|---|--:|--:|--:|--:|--:|
| Click a bar, first after loading | 3 | 104 | 104 (max) | 153 | 168 (max) |
| Click another bar | 57 | 95 | 108 | 105 | 129 |
| Click a bar clicked before | 30 | 37 | 41 | 39 | 41 |
| Drag across dates, first | 3 | 134 | 134 (max) | 216 | 218 (max) |
| Drag further | 60 | 109 | 134 | 252 | 323 |
| Control bar pill, first | 3 | 574 | 575 (max) | 846 | 870 (max) |
| Another pill | 12 | 437 | 528 | 658 | 895 |
| A pill used before | 18 | 207 | 273 | 384 | 504 |

### 10 million rows

| Gesture | Samples | Threaded p50 | p95 | Single-threaded p50 | p95 |
|---|--:|--:|--:|--:|--:|
| Click a bar, first after loading | 3 | 555 | 569 (max) | 2,218 | 2,234 (max) |
| Click another bar | 57 | 463 | 538 | 576 | 849 |
| Click a bar clicked before | 30 | 39 | 43 | 39 | 41 |
| Drag across dates, first | 3 | 1,016 | 1,033 (max) | 3,218 | 3,218 (max) |
| Drag further | 60 | 616 | 842 | 2,000 | 2,772 |
| Control bar pill, first | 3 | 3,043 | 3,057 (max) | 6,563 | 6,799 (max) |
| Another pill | 12 | 2,596 | 2,791 | 5,218 | 7,493 |
| A pill used before | 18 | 1,302 | 1,810 | 3,142 | 4,308 |

## Until the whole page has stopped changing

This adds the headline numbers and the sentence over each chart. The sentences wait 250 ms on purpose (`SETTLE` in `src/ui/takeaways.ts`), so that a drag doesn't rewrite them at every step.

### 1 million rows

| Gesture | Samples | Threaded p50 | p95 | Single-threaded p50 | p95 |
|---|--:|--:|--:|--:|--:|
| Click a bar, first after loading | 3 | 340 | 341 (max) | 388 | 388 (max) |
| Click another bar | 57 | 337 | 344 | 360 | 379 |
| Click a bar clicked before | 30 | 338 | 341 | 362 | 387 |
| Drag across dates, first | 3 | 366 | 369 (max) | 471 | 472 (max) |
| Drag further | 60 | 364 | 375 | 497 | 580 |
| Control bar pill, first | 3 | 574 | 575 (max) | 846 | 870 (max) |
| Another pill | 12 | 437 | 528 | 658 | 895 |
| A pill used before | 18 | 362 | 367 | 544 | 636 |

### 10 million rows

| Gesture | Samples | Threaded p50 | p95 | Single-threaded p50 | p95 |
|---|--:|--:|--:|--:|--:|
| Click a bar, first after loading | 3 | 938 | 939 (max) | 2,218 | 2,234 (max) |
| Click another bar | 57 | 802 | 909 | 1,183 | 1,629 |
| Click a bar clicked before | 30 | 656 | 680 | 1,018 | 1,435 |
| Drag across dates, first | 3 | 1,016 | 1,033 (max) | 3,218 | 3,218 (max) |
| Drag further | 60 | 1,251 | 1,643 | 4,064 | 5,211 |
| Control bar pill, first | 3 | 3,043 | 3,057 (max) | 6,563 | 6,799 (max) |
| Another pill | 12 | 2,596 | 2,791 | 5,218 | 7,493 |
| A pill used before | 18 | 1,929 | 2,194 | 4,651 | 5,529 |

## What this says

- A click or drag on a chart is answered from Mosaic's pre-aggregated tables. At 1 million rows they keep the charts near 100 ms on the threaded engine, a little over at p95. Single-threaded, a drag takes about 250 ms.
- A filter from the control bar or the rail rebuilds the view that every chart, Check and headline number reads, so nothing pre-aggregated helps it. It is the slowest gesture: about half a second at 1 million rows, and seconds at 10 million.
- At 10 million rows nothing new comes within 100 ms. The time to work everything out after the rows changed was 10.6, 10.0, 9.8 s threaded and 28.2, 32.0, 31.7 s single-threaded (1.2, 1.3, 1.2 s and 3.1, 3.0, 3.4 s at 1 million).

No change to the engine was tried here: this measures what Phase 4 ships.

## How it was measured

- **Machine:** Apple M5 Pro, 18 cores, 48 GB, macOS (Darwin 27.3.0). Headless Chrome 159, DuckDB-Wasm (engine v2.0.0), Vite development server, window 1280 × 1000. Load averages were between 1.9 and 3.6 around the run, so the machine was not wholly idle.
- **App:** the real Explore dashboard of the sample lending data, with its four charts, four headline numbers, Checks and sentences.
- **Rows:** the synthetic sample repeated to 1,000,000 or 10,000,000 rows, with a new ID on each and amounts and rates varied by a fixed hash. After the drafted definitions, 984,513 and 9,841,486 are used. A file that size was not loaded from disk, so reading a CSV is not measured.
- **A time** starts at the first mouse event of a gesture, sent by Chrome itself, and ends at the last change to the page before it went 1.5 s without a query or a change. It is a change to the DOM, not the frame on screen. The chart under the mouse is left out. Animations are off (reduced motion).
- **Cold** is the first gesture of its kind after a fresh server, browser and engine: 3 of each, so the median and the largest are given instead of p95. **Warm** gestures ask for something new. A bar or pill **used before** may be answered from Mosaic's memory of the query.
- **Clicks** are on the state chart (20 bars, then the first 10 again). **Drags** are 20 steps across the month chart. **Pills** are the five grades, with Reset between, untimed.
- **p50 and p95** are nearest-rank over three loads.

Run it again with:

```bash
node .claude/skills/verify-datapier/drive.mjs bench --out /tmp/bench
node .claude/skills/verify-datapier/drive.mjs bench --out /tmp/bench --single-thread
```

Every sample is in [2026-12-27-crossfilter-benchmark.json](2026-12-27-crossfilter-benchmark.json).
