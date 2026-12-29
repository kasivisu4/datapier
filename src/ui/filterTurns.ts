// Changes to the dashboard's filters, one after another. A filter's values are looked up in the data before it is
// saved, so a second click can come while the first is still on its way: it has to build on the first, not on what
// the page still shows. Pure: no DOM.

/** What a column's filter becomes; null takes it off. */
export type FilterChange = { keep?: string[]; min?: string; max?: string; contains?: string; missing?: 'drop' | 'only' } | null;

export function filterTurns(apply: (column: string, to: FilterChange) => Promise<unknown>) {
  const wanted = new Map<string, { to: FilterChange }>();
  let turn: Promise<unknown> = Promise.resolve();
  const change = (column: string, to: FilterChange) => {
    const mine = { to };
    wanted.set(column, mine);
    turn = turn.then(async () => {
      // A later change of the same column holds this one too.
      if (wanted.get(column) !== mine) return;
      try { await apply(column, to); } finally { if (wanted.get(column) === mine) wanted.delete(column); }
    }).catch(() => {});
    return turn;
  };
  return {
    change,
    /** Keep one more value, or one fewer, than the last change asked for, or than `kept`, the filter in force. */
    toggle(column: string, kept: string[], value: string) {
      const last = wanted.get(column), on = last ? last.to?.keep ?? [] : kept;
      const keep = on.includes(value) ? on.filter((x) => x !== value) : [...on, value];
      return change(column, keep.length ? { keep } : null);
    },
    /** `group` once every change before it is through, with none of them forgotten: several filters set or taken off together. */
    together(group: () => Promise<unknown>) {
      turn = turn.then(group).catch(() => {});
      return turn;
    },
    /** `done` once every change before it is through, forgetting those that haven't started. */
    clear(done: () => unknown) {
      wanted.clear();
      turn = turn.then(done).catch(() => {});
      return turn;
    },
  };
}
