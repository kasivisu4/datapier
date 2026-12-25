// Where every Tile sits on the dashboard and how big its chart is. The one place that decides both:
// drawing (buildSpec) and the page (Dashboard) follow it. Pure.
//
// The dashboard is a Grid: 12 columns wide, as many rows as it needs, and every Tile has its own box on it.
// Nothing shares a height, so growing one chart changes that chart alone: what is under it moves down, and the
// space it leaves beside it is free for another. Tiles rise until they touch something, so the only empty
// spaces are ones a chart can be put in. A gesture or a Tool call makes a new Grid (`put`, `fillHole`, `pullSide`,
// `pullBottom`, `remove`); `arrange` turns it into pixels.

/** @guide arrange 0
 * Each chart has its own place and size. Changing one never stretches the chart beside it.
 */

/** A place on the Grid: its left column (from 0), its top row, and how many of each it covers. */
export interface Box { x: number; y: number; w: number; h: number }
/** `auto`: nobody chose its height, so it is stored as 0 and follows what the chart needs. */
export interface GridTile extends Box { id: string; auto?: boolean }
export type Grid = GridTile[];

export const COLUMNS = 12;
export const GAP = 16;
/** One row of the Grid, in pixels. With the gap, a chart grows 40 pixels at a time. */
export const ROW = 24;
const STEP = ROW + GAP;
/** The smallest box that still shows a chart. */
export const LEAST = { w: 3, h: 6 };
/** The tallest one can be pulled. */
const MOST_ROWS = 30;

/** What is stored for a Tile: its box, once anything was moved. Before that, a share of a row (percent) and a plot height (pixels). */
export interface Placed {
  id: string;
  at?: Box | null;
  width?: number;
  height?: number;
}

/** What one Tile asks for. */
export interface Slot extends Placed {
  /** For categories down the left: how many, since each needs a line of its own. */
  bars?: number;
  /** Room the labels under the plot need, when more than usual (turned labels). */
  below?: number;
  /** The narrowest a chart can be drawn and still read: long names down the left need more. */
  min?: number;
  /** What its card needs besides the plot, in pixels: its header, and any words under the chart. */
  chrome?: number;
  /** How much of that is its header, once measured: a title on two lines makes room above every plot beside it. */
  head?: number;
  /** A block of words: exactly this many rows, whatever is beside it. */
  rows?: number;
  /** On a page to work on (Explore), where more charts in sight matter more than size: a height nobody chose is shorter. */
  dense?: boolean;
  /** Hidden. It gives its place away while it is, and gets it back after. */
  gone?: boolean;
}

/** The box a plot is drawn in. Charts side by side get the same one, so tops and baselines match. */
export interface Frame {
  height: number;
  marginTop: number;
  marginBottom: number;
}

/** A Tile on screen, from top left to bottom right. */
export interface Cell {
  id: string;
  box: Box;
  /** The width a chart is drawn at, so it fills its card exactly instead of being scaled. */
  width: number;
  frame: Frame;
  /** The height of the tallest header beside it, for its own to match, so the plots start level. */
  head?: number;
}

/** A Tile's share of a row until someone changes it: two side by side. */
export const DEFAULT_WIDTH = 50;
/** The smallest share a Tile can be given, in percent. */
export const MIN_WIDTH = 20;
/** The narrowest a card can be and still show a chart. */
const MIN_CARD = 190;
/** A card's padding and border: the chart is this much narrower than its card. */
export const CARD_INSET = 34;
/** Above the plot: the value axis's title, or the average's label. */
const TOP = 24;
/** Below the plot: tick labels (dates take two lines), then the axis title. */
const BELOW = 40;
/** The plot's own height, between its margins. A chart with the whole width is taller too. */
export const PLOT = { normal: 190, large: 300, most: 560 };
/** The box of an ordinary chart, for what stands in for one before its data is in. */
export const PLOT_FRAME: Frame = { height: TOP + PLOT.normal + BELOW, marginTop: TOP, marginBottom: BELOW };
/** `level`: a line may be this tight when that keeps a plot level with the one beside it. */
const PER_BAR = { normal: 18, large: 22, least: 13, level: 12 };
/** The same where charts are dense. 144 fits an ordinary card into whole rows, with nothing left over under the plot. */
const DENSE = { plot: { normal: 144, large: 240 }, bar: { normal: 14, large: 18 } };
/** A card's header, padding and border, until it has been measured. */
export const CHROME = 62;
/** The line of words under a chart. Every chart leaves room for one, so a chart looks the same whatever is beside it. */
export const WORDS = 22;
/** What a color legend needs on top of that, until it has been measured. */
export const RAMP = 24;

/** Below this, charts side by side can't be read: one column, whatever the Grid says. */
export const oneColumn = (width: number) => width < 600;
/** Rows for a plot this tall, with everything around it. */
export const rowsFor = (plot: number, chrome = CHROME, below = BELOW) => Math.max(LEAST.h, Math.ceil((chrome + TOP + plot + below + GAP) / STEP));
/** Rows for words this tall in pixels: a block has no plot, header or least size. */
export const rowsForWords = (px: number) => Math.max(1, Math.ceil((px + GAP) / STEP));
/** The shortest plot, in pixels. */
const LEAST_PLOT = 60;
/** The plot a box this tall holds, in pixels. */
export const plotOf = (h: number, chrome = CHROME, below = BELOW) => Math.max(LEAST_PLOT, h * STEP - GAP - chrome - TOP - below);

/** The rows a Tile needs on its own. */
function wants(s: Slot, large: boolean): number {
  if (s.rows) return s.rows;
  const k = large ? 'large' : 'normal';
  const plots = s.dense ? DENSE.plot : PLOT, perBar = s.dense ? DENSE.bar : PER_BAR;
  const plot = s.height || (s.bars == null ? plots[k] : Math.min(PLOT.most, Math.max(plots[k], s.bars * perBar[k])));
  return Math.max(needs(s), rowsFor(plot, s.chrome, s.below));
}
/** The shortest plot it can be read at: a line for each category's name. */
const leastPlot = (s: Slot, perBar = PER_BAR.least) => (s.bars ? Math.max(LEAST_PLOT, Math.min(PLOT.most, s.bars * perBar)) : LEAST_PLOT);
/** The fewest rows it can be read at. */
const needs = (s: Slot) => s.rows ?? rowsFor(leastPlot(s), s.chrome, s.below);

/** What a chart needs around its plot when the plots of these charts, side by side, start and end level. */
function roomOf(row: Slot[]): { chrome: number; below: number; head?: number } {
  const charts = row.filter((s) => !s.rows);
  const heads = charts.flatMap((s) => (s.head == null ? [] : [s.head]));
  const chromes = charts.map((s) => s.chrome ?? CHROME);
  const below = Math.max(BELOW, ...charts.map((s) => s.below ?? 0));
  if (!heads.length || heads.length < charts.length) return { chrome: Math.max(CHROME, ...chromes), below };
  // The tallest header, and the most words under a plot, may be on different cards.
  const head = Math.max(...heads);
  return { chrome: head + Math.max(...charts.map((s, i) => chromes[i] - s.head!)), below, head };
}
/** What a Tile needs around its own plot, its header as tall as the tallest beside it. */
const ownChrome = (s: Slot, head?: number) => (s.chrome ?? CHROME) + (head != null && s.head != null ? Math.max(0, head - s.head) : 0);
/** A Tile that leaves the room its neighbours need too. */
const among = (s: Slot, row: Slot[]): Slot => (s.rows ? s : { ...s, ...roomOf(row) });

const right = (b: Box) => b.x + b.w;
const bottom = (b: Box) => b.y + b.h;
const across = (a: Box, b: Box) => a.x < right(b) && b.x < right(a);
const level = (a: Box, b: Box) => a.y < bottom(b) && b.y < bottom(a);
const overlap = (a: Box, b: Box) => across(a, b) && level(a, b);
export const endOf = (grid: Grid) => grid.reduce((a, t) => Math.max(a, bottom(t)), 0);
export const boxOf = (grid: Grid, id: string) => grid.find((t) => t.id === id);
const clean = (b: Box): Box => ({ x: b.x, y: b.y, w: b.w, h: b.h });
export const sameGrid = (a: Grid, b: Grid) => a.length === b.length && a.every((t, i) => t.id === b[i].id && t.x === b[i].x && t.y === b[i].y && t.w === b[i].w && t.h === b[i].h);

/**
 * Every Tile risen until it touches something, with none on top of another. Who was higher stays higher; on a tie,
 * `first` (the one being moved) goes above, then whoever is further left.
 */
export function settle(grid: Grid, first?: string): Grid {
  const out: Grid = [];
  const rank = (t: GridTile) => (t.id === first ? 0 : 1);
  for (const t of [...grid].sort((a, b) => a.y - b.y || rank(a) - rank(b) || a.x - b.x)) {
    const w = Math.max(1, Math.min(COLUMNS, t.w)), x = Math.max(0, Math.min(COLUMNS - w, t.x));
    const at = { ...t, x, w };
    at.y = out.reduce((y, o) => (across(o, at) ? Math.max(y, bottom(o)) : y), 0);
    out.push(at);
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Split 12 columns by these shares, each at least `least`. */
function columnsFor(shares: number[], least = 2): number[] {
  const sum = shares.reduce((a, b) => a + b, 0) || 1;
  const out = shares.map((s) => Math.max(least, Math.floor((s / sum) * COLUMNS)));
  const short = (i: number) => (shares[i] / sum) * COLUMNS - out[i];
  const order = () => out.map((_, i) => i);
  while (out.reduce((a, b) => a + b, 0) < COLUMNS) out[order().sort((a, b) => short(b) - short(a) || a - b)[0]]++;
  while (out.reduce((a, b) => a + b, 0) > COLUMNS) out[order().filter((i) => out[i] > 1).sort((a, b) => short(a) - short(b) || b - a)[0]]--;
  return out;
}

/** A card's width from its stored place, before its neighbours are known. */
export const cardWidth = (s: Placed, width: number) => Math.round(oneColumn(width) ? width : pixels(s.at?.w ?? ((s.width ?? DEFAULT_WIDTH) / 100) * COLUMNS, width));
/** The box for a plot this tall. */
export const frameOf = (plot: number, below = BELOW): Frame => ({ height: TOP + plot + Math.max(BELOW, below), marginTop: TOP, marginBottom: Math.max(BELOW, below) });

const pixels = (w: number, width: number) => (w * (width + GAP)) / COLUMNS - GAP;
const fits = (s: Slot, w: number, width: number) => pixels(w, width) >= Math.max(MIN_CARD, (s.min ?? 0) + CARD_INSET);

/**
 * Tiles nobody placed, in their order: two to a row, or as their shares say, and every row filled. Charts in a row
 * are as tall as the one that needs most.
 */
function flow(slots: Slot[], width: number): Grid {
  const rows: Slot[][] = [];
  let used = 0;
  for (const s of slots) {
    const share = s.width ?? DEFAULT_WIDTH;
    const row = rows.at(-1);
    const together = row && used + share <= 100 && columnsFor([...row, s].map((x) => x.width ?? DEFAULT_WIDTH)).every((w, i) => fits([...row, s][i], w, width));
    if (together) { row.push(s); used += share; } else { rows.push([s]); used = share; }
  }
  let y = 0;
  return rows.flatMap((row) => {
    const w = columnsFor(row.map((s) => s.width ?? DEFAULT_WIDTH));
    const h = Math.max(...row.map((s) => wants(among(s, row), row.length === 1)));
    const charts = row.filter((s) => !s.rows), tall = charts.length ? Math.max(...charts.map((s) => wants(among(s, row), row.length === 1))) : h;
    let x = 0;
    const out = row.map((s, i) => { const t = { id: s.id, x, y, w: w[i], h: s.rows ?? tall, ...(s.height ? {} : { auto: true }) }; x += w[i]; return t; });
    y += h;
    return out;
  });
}

/** An empty space a chart can go in: `open` at the bottom, where nothing is below it. */
export interface Hole extends Box { open: boolean }

/** The empty spaces, from top left. */
export function holesIn(grid: Grid): Hole[] {
  const end = endOf(grid);
  // Each column's empty runs, then neighbours with the same run together.
  const runs = Array.from({ length: COLUMNS }, (_, x) => {
    const mine = grid.filter((t) => t.x <= x && x < right(t)).sort((a, b) => a.y - b.y);
    const out: [number, number][] = [];
    let y = 0;
    for (const t of mine) { if (t.y > y) out.push([y, t.y]); y = Math.max(y, bottom(t)); }
    if (y < end) out.push([y, end]);
    return out;
  });
  const holes: Hole[] = [];
  runs.forEach((list, x) => {
    for (const [from, to] of list) {
      const left = holes.find((h) => right(h) === x && h.y === from && bottom(h) === to);
      if (left) left.w++;
      else holes.push({ x, y: from, w: 1, h: to - from, open: to === end });
    }
  });
  return holes.filter((h) => h.w >= LEAST.w && h.h >= 4).sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * The Grid without one Tile. Its neighbours on one side take its width if they line up with it, so a row stays a
 * full row. Otherwise what is under it rises.
 */
export function remove(grid: Grid, id: string): Grid {
  const gone = boxOf(grid, id);
  const rest = grid.filter((t) => t.id !== id);
  if (!gone) return grid;
  for (const side of ['right', 'left'] as const) {
    const next = rest.filter((t) => level(t, gone) && (side === 'right' ? t.x === right(gone) : right(t) === gone.x));
    const covers = next.reduce((a, t) => a + t.h, 0) === gone.h && next.every((t) => t.y >= gone.y && bottom(t) <= bottom(gone));
    if (next.length && covers) return settle(rest.map((t) => (next.includes(t) ? { ...t, x: side === 'right' ? gone.x : t.x, w: t.w + gone.w } : t)));
  }
  return settle(rest);
}

/** Put a new box into the first empty space that holds it, or at the bottom. */
function add(grid: Grid, slots: Slot[], width: number): Grid {
  let out = grid;
  const rest: Slot[] = [];
  for (const s of slots) {
    const h = wants(s, false);
    // A heading runs across the page, so no gap between charts holds it.
    const hole = !(s.rows && s.width === 100) && holesIn(out).find((x) => fits(s, x.w, width) && (x.open || x.h >= Math.min(h, 7)));
    if (hole) out = settle([...out, { id: s.id, ...clean(hole), h: hole.open || s.rows ? h : hole.h, ...(s.height ? {} : { auto: true }) }], s.id);
    else rest.push(s);
  }
  const end = endOf(out);
  return settle([...out, ...flow(rest, width).map((t) => ({ ...t, y: t.y + end }))]);
}

/** Where every Tile is, at this width of the page. Hidden ones are left out. */
export function gridFor(slots: Slot[], width: number): Grid {
  const byId = new Map(slots.map((s) => [s.id, s]));
  const placed = slots.filter((s) => s.at);
  const shown = slots.filter((s) => !s.gone);
  if (!placed.length) return flow(shown, width);
  const stored: Grid = placed.map((s) => ({ id: s.id, ...clean(s.at!), ...(s.at!.h ? {} : { auto: true }) }));
  // Heights nobody chose are the same for charts side by side.
  const rowOf = (t: GridTile) => stored.filter((o) => o.y === t.y && !byId.get(o.id)!.gone).map((o) => byId.get(o.id)!);
  const beside = (t: GridTile) => among(byId.get(t.id)!, rowOf(t));
  const least = (t: GridTile) => { const s = byId.get(t.id)!; return needs({ ...s, chrome: ownChrome(s, roomOf(rowOf(t)).head) }); };
  const tall = (t: GridTile) => Math.max(...stored.filter((o) => o.auto && o.y === t.y && !byId.get(o.id)!.rows).map((o) => wants(beside(o), o.w === COLUMNS)));
  const sized = stored.map((t) => ({ ...t, h: byId.get(t.id)!.rows ?? (t.auto ? tall(t) : Math.max(t.h, least(t))) }));
  let grid = settle(sized);
  for (const s of placed) if (s.gone) grid = remove(grid, s.id);
  // Too narrow a window for some: as many side by side as fit, in the same order. What is stored isn't changed.
  if (!oneColumn(width) && grid.some((t) => pixels(t.w, width) < MIN_CARD)) {
    grid = flow(grid.map((t) => ({ ...byId.get(t.id)!, at: null, width: (t.w / COLUMNS) * 100, height: plotOf(t.h, byId.get(t.id)!.chrome, byId.get(t.id)!.below) })), width);
  }
  return add(grid, shown.filter((s) => !s.at), width);
}

/** One under the other, in reading order. */
const inOneColumn = (grid: Grid): Grid => settle([...grid].sort((a, b) => a.y - b.y || a.x - b.x).map((t, i) => ({ ...t, x: 0, w: COLUMNS, y: i })));

/** The Grid on screen: one column in a narrow window. */
export const gridOnScreen = (slots: Slot[], width: number): Grid => (oneColumn(width) ? inOneColumn(gridFor(slots, 1200)) : gridFor(slots, width));

/** The Tiles in pixels. */
export function arrange(slots: Slot[], width: number): Cell[] {
  const byId = new Map(slots.map((s) => [s.id, s]));
  const grid = gridOnScreen(slots, width);
  return grid.map((t) => {
    const mine = byId.get(t.id)!;
    // Charts side by side leave the same room around the plot, so their axes are level. Also when one of them is
    // taller: pulling its edge must not redraw the chart beside it.
    const row = roomOf(mine.rows ? [mine] : grid.filter((o) => o.y === t.y).map((o) => byId.get(o.id)!));
    // Except where that leaves too little to read it by: then it keeps only what it needs itself.
    const shared = plotOf(t.h, row.chrome, row.below);
    const readable = mine.rows || shared >= leastPlot(mine, PER_BAR.level);
    const plot = readable ? shared : Math.max(shared, Math.min(leastPlot(mine), plotOf(t.h, ownChrome(mine, row.head), row.below)));
    return { id: t.id, box: clean(t), width: Math.max(120, Math.floor(pixels(t.w, width) - CARD_INSET)), frame: frameOf(plot, row.below), ...(row.head != null && !mine.rows ? { head: row.head } : {}) };
  });
}

/** What to store for each Tile, in reading order. */
export const placesOf = (grid: Grid): { id: string; at: Box }[] => grid.map((t) => ({ id: t.id, at: { ...clean(t), h: t.auto ? 0 : t.h } }));

// ---------- changes to a Grid ----------

/** Where a Tile can be put, next to another: in its column, above or below; sharing its width, beside it; or in its place. */
export const SIDES = ['left', 'right', 'above', 'below', 'swap'] as const;
export type Side = (typeof SIDES)[number];

/** Whether a box can be cut in two, side by side. */
export const splits = (b: Box) => b.w >= 2 * LEAST.w;

/** Put one Tile next to another. The other Tiles stay as they are, and move only as far as they must. */
export function put(grid: Grid, id: string, on: string, side: Side): Grid {
  const mine = boxOf(grid, id), there = boxOf(grid, on);
  if (!mine || !there || id === on) return grid;
  if (side === 'swap') {
    return settle(grid.map((t) => (t.id === id ? { ...t, ...clean(there), auto: there.auto } : t.id === on ? { ...t, ...clean(mine), auto: mine.auto } : t)));
  }
  const rest = remove(grid, id);
  const to = boxOf(rest, on)!;
  if (side === 'above' || side === 'below') {
    const y = side === 'above' ? to.y : bottom(to);
    return settle([...rest, { ...mine, x: to.x, w: to.w, y }], id);
  }
  // Too narrow to share: below instead.
  if (!splits(to)) return put(grid, id, on, 'below');
  const half = Math.floor(to.w / 2), keep = to.w - half;
  const x = side === 'left' ? to.x : to.x + keep;
  return settle([
    ...rest.map((t) => (t.id === on ? { ...t, x: side === 'left' ? to.x + half : to.x, w: keep } : t)),
    { ...mine, x, y: to.y, w: half, h: to.h, auto: to.auto },
  ]);
}

/** Put a Tile in an empty space, as wide as it, and as tall when something is below it. */
export function fillHole(grid: Grid, id: string, hole: Hole): Grid {
  const mine = boxOf(grid, id);
  if (!mine) return grid;
  const rest = remove(grid, id);
  // Taking the Tile away can make the space larger.
  const shared = (h: Box) => Math.max(0, Math.min(right(h), right(hole)) - Math.max(h.x, hole.x)) * Math.max(0, Math.min(bottom(h), bottom(hole)) - Math.max(h.y, hole.y));
  const to = holesIn(rest).filter((h) => shared(h) > 0).sort((a, b) => shared(b) - shared(a))[0] ?? hole;
  const h = to.h < LEAST.h ? LEAST.h : to.h > MOST_ROWS ? mine.h : to.h;
  return settle([...rest, { id, ...clean(to), h }], id);
}

/** Put a Tile under everything, in these columns. */
export function toBottom(grid: Grid, id: string, x: number, w: number): Grid {
  const mine = boxOf(grid, id);
  if (!mine) return grid;
  const rest = remove(grid, id);
  return settle([...rest, { ...mine, x, w, y: endOf(rest) }]);
}

/** Put a Tile across the whole page, on top of another and everything beside that one. */
export function acrossPage(grid: Grid, id: string, on: string): Grid {
  const mine = boxOf(grid, id), to = boxOf(grid, on);
  if (!mine || !to || id === on) return grid;
  return settle([...grid.filter((t) => t.id !== id), { ...mine, x: 0, w: COLUMNS, y: to.y }], id);
}

/** Put a Tile at a position in reading order, counting from 0. */
export function toIndex(grid: Grid, id: string, to: number): Grid {
  const others = grid.filter((t) => t.id !== id), last = others.at(-1);
  if (!last || !boxOf(grid, id)) return grid;
  return to >= others.length ? toBottom(grid, id, last.x, last.w) : put(grid, id, others[Math.max(0, to)].id, 'above');
}

/** The Tiles on both sides of the line at a Tile's right edge, as far as they touch each other along it. */
function alongEdge(grid: Grid, id: string): { left: Set<string>; right: Set<string> } {
  const mine = boxOf(grid, id)!, line = right(mine);
  const out = { left: new Set([id]), right: new Set<string>() };
  const touching = grid.filter((t) => right(t) === line || t.x === line);
  for (let grew = true; grew;) {
    grew = false;
    for (const t of touching) {
      const [own, other] = t.x === line ? [out.right, out.left] : [out.left, out.right];
      if (!own.has(t.id) && [...other].some((o) => level(boxOf(grid, o)!, t))) { own.add(t.id); grew = true; }
    }
  }
  return out;
}
/** Whether pulling a Tile's right edge also moves its neighbours'. */
export const sharesEdge = (grid: Grid, id: string) => !!boxOf(grid, id) && alongEdge(grid, id).right.size > 0;

/**
 * Pull a Tile's right edge to a column. What touches it on the other side gives or takes the width. Pulled well past
 * the point where that is too narrow to read, the neighbours go below instead. With nothing beside it, only this Tile changes.
 */
export function pullSide(grid: Grid, id: string, to: number): Grid {
  const mine = boxOf(grid, id);
  if (!mine) return grid;
  const line = right(mine), sides = alongEdge(grid, id);
  const on = (s: Set<string>) => grid.filter((t) => s.has(t.id));
  const least = Math.max(...on(sides.left).map((t) => t.x + LEAST.w));
  if (!sides.right.size) {
    // Nothing touches the edge: up to whatever is next.
    const wall = Math.min(COLUMNS, ...grid.filter((t) => t.id !== id && level(t, mine) && t.x >= line).map((t) => t.x));
    const w = Math.max(LEAST.w, Math.min(wall, to) - mine.x);
    return settle(grid.map((t) => (t.id === id ? { ...t, w } : t)), id);
  }
  const most = Math.min(...on(sides.right).map((t) => right(t) - LEAST.w));
  if (to > most + 1) {
    const w = Math.max(...on(sides.right).map(right)) - mine.x;
    return settle(grid.map((t) => (t.id === id ? { ...t, w } : t)), id);
  }
  const x = Math.max(least, Math.min(most, to));
  return settle(grid.map((t) => (sides.left.has(t.id) ? { ...t, w: x - t.x } : sides.right.has(t.id) ? { ...t, x, w: right(t) - x } : t)));
}

/** Give a Tile this many rows. Only it changes: what is under it moves down or up. */
export const pullBottom = (grid: Grid, id: string, h: number): Grid =>
  settle(grid.map((t) => (t.id === id ? { ...t, h: Math.max(LEAST.h, Math.min(MOST_ROWS, h)), auto: undefined } : t)));

/** Give a Tile this many columns: from its neighbours when it has some, or on its own. */
export function setColumns(grid: Grid, id: string, w: number): Grid {
  const mine = boxOf(grid, id);
  if (!mine || mine.w === w) return grid;
  if (w >= COLUMNS) return settle(grid.map((t) => (t.id === id ? { ...t, x: 0, w: COLUMNS } : t)), id);
  if (right(mine) < COLUMNS || !mine.x) return pullSide(grid, id, Math.min(COLUMNS, mine.x + w));
  // At the right side, its left edge moves: the right edge of what is beside it.
  const beside = grid.find((t) => right(t) === mine.x && level(t, mine));
  return beside ? pullSide(grid, beside.id, COLUMNS - w) : settle(grid.map((t) => (t.id === id ? { ...t, x: COLUMNS - w, w } : t)), id);
}

/** Percent of the width, in columns. */
export const columnsOf = (pct: number) => Math.max(LEAST.w, Math.min(COLUMNS, Math.round((pct / 100) * COLUMNS)));
export const percentOf = (w: number) => Math.round((w / COLUMNS) * 100);

/** One row as a Tool call describes it: columns from left to right, each a stack of Tiles. */
export interface RowOf { columns: { tiles: string[]; width?: number }[]; height?: number }
/** Rows of a stack, when nobody says how tall. */
const STACKED = 8;

/** A Grid from rows, columns and stacks. A chart beside a stack is as tall as the whole stack. */
export function fromRows(rows: RowOf[]): Grid {
  let y = 0;
  const out: Grid = [];
  for (const row of rows) {
    if (!row.columns.length) continue;
    const each = 100 / row.columns.length;
    const w = columnsFor(row.columns.map((c) => c.width ?? each));
    const most = Math.max(...row.columns.map((c) => c.tiles.length));
    const h = Math.max(row.height ? rowsFor(row.height) : most > 1 ? most * STACKED : rowsFor(PLOT.normal), most * LEAST.h);
    const auto = most === 1 && !row.height ? { auto: true } : {};
    let x = 0;
    row.columns.forEach((c, i) => {
      let top = y;
      c.tiles.forEach((id, k) => {
        const part = Math.floor(h / c.tiles.length) + (k < h % c.tiles.length ? 1 : 0);
        out.push({ id, x, y: top, w: w[i], h: part, ...auto });
        top += part;
      });
      x += w[i];
    });
    y += h;
  }
  return settle(out);
}

/** Cells as nested rows and columns, for a spec that can only say "beside" and "below". */
export type Nest = string | { row: Nest[] } | { column: Nest[] };
export function nest(cells: { id: string; box: Box }[]): Nest[] {
  type C = { id: string; box: Box };
  const cut = (list: C[], from: (b: Box) => number, to: (b: Box) => number): C[][] => {
    const out: C[][] = [];
    let end = -1;
    for (const c of [...list].sort((a, b) => from(a.box) - from(b.box))) {
      if (from(c.box) >= end || !out.length) out.push([c]); else out.at(-1)!.push(c);
      end = Math.max(end, to(c.box));
    }
    return out;
  };
  const columns = (list: C[]): Nest[] => {
    const parts = cut(list, (b) => b.x, right);
    return parts.map((p) => {
      if (p.length === 1) return p[0].id;
      const down = cut(p, (b) => b.y, bottom);
      // Cells that can't be cut apart are listed one under the other.
      if (parts.length === 1 && down.length === 1) return { column: p.map((c) => c.id) };
      return { column: down.map((d) => (d.length === 1 ? d[0].id : { row: columns(d) })) };
    });
  };
  return cut(cells, (b) => b.y, bottom).map((r) => ({ row: columns(r) }));
}
