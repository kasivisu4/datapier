// The data contract of the Data Product that is open, and whether some data keeps it. The rules are in core/contract.ts.
import { create } from 'zustand';
import { checkContract, repeatedSql, suggestContract, type Contract, type HeldContract } from '../core/contract';
import type { FoundFlag } from '../core/flags';
import { quoteIdent, RAW_TABLE, sourceOf } from '../core/pack';
import { StoreError } from '../core/stores';
import { query } from '../engine/duckdb';
import { iMay, useAccount, useWorkspace } from './person';
import { useApp, type OpenProduct } from './store';
import { asked, stores } from './workspace';

/** `held` is undefined until it is known, and for who may not see it. `broken`: where the data that is open breaks it. */
export const useContract = create<{ of: string | null; held: HeldContract | null | undefined; broken: FoundFlag[] | null; problem: string }>(() => ({ of: null, held: undefined, broken: null, problem: '' }));
/** Who only reads what is published isn't told of one, and another workspace's isn't theirs to see. */
const sees = (p: OpenProduct | null) => !!p && (p.kind === 'draft' || p.at.workspaceId === useWorkspace.getState().current?.id) && iMay('draft.read', { own: p.at.author.userId === useAccount.getState().user?.id });

export const contractOf = (productId: string) => stores().metadata.getContract(productId);

/** The newest date in the contract's column, or when the data that is open was read. Null when there is none. */
export async function newestOf(c: Contract): Promise<string | null> {
  const { profile, pulled } = useApp.getState(), by = c.fresh?.column;
  if (by === undefined) return pulled?.at ?? null;
  if (!profile?.columns.some((x) => x.name === by)) return null;
  const [r] = await query(`SELECT CAST(max(TRY_CAST(${quoteIdent(by)} AS DATE)) AS VARCHAR) AS d FROM ${RAW_TABLE}`, 'Contract: how new the data is');
  return r?.d == null ? null : String(r.d);
}

/** Where the data that is open breaks it. Its key is looked at after cleaning, as the charts read it. */
export async function brokenBy(c: Contract): Promise<FoundFlag[]> {
  const { profile, history: { present: { brief } } } = useApp.getState();
  if (!profile) return [];
  const names = new Set(profile.columns.map((x) => x.name));
  const [repeated, newest] = await Promise.all([
    c.key?.every((k) => names.has(k)) ? query(repeatedSql(c.key, sourceOf(brief)), 'Contract: rows without a key').then(([r]) => Number(r?.n)) : undefined,
    c.fresh ? newestOf(c) : undefined,
  ]);
  return checkContract(c, { columns: profile.columns, rows: profile.rows, ...(repeated === undefined ? {} : { repeated }), ...(newest === undefined ? {} : { newest }), now: new Date().toISOString() });
}

export async function loadContract() {
  const { product, phase } = useApp.getState(), of = product && sees(product) ? product.at.productId : null;
  if (useContract.getState().of !== of) useContract.setState({ of, held: undefined, broken: null, problem: '' });
  if (!of || phase !== 'ready') return;
  try {
    const held = await contractOf(of);
    if (useContract.getState().of !== of) return;
    useContract.setState({ held, problem: '', ...(held ? {} : { broken: null }) });
    const broken = held && await brokenBy(held.contract);
    if (useContract.getState().of === of && useContract.getState().held === held) useContract.setState({ broken });
  } catch (e) {
    // Who only reads the version isn't told that there is one.
    if (useContract.getState().of === of) useContract.setState({ held: undefined, broken: null, problem: e instanceof StoreError && e.problem === 'missing' ? '' : e instanceof Error ? e.message : String(e) });
  }
}
useApp.subscribe?.((s, was) => { if (s.product !== was.product || s.phase !== was.phase || (s.product && s.history.present.brief.silver !== was.history.present.brief.silver)) void loadContract(); });

const open = () => { const { of, held } = useContract.getState(); if (!of || held === undefined) throw new Error('Open the Data Product first.'); return { of, seen: held?.revision ?? 0 }; };
/** Sets the contract of the Data Product that is open, for this data and every next one. Null takes it away. */
export async function saveContract(contract: Contract | null) {
  const { of, seen } = open();
  try { await stores().metadata.setContract(asked(), of, contract, seen); } finally { await loadContract(); }
}
/** A first one from the data that is open. */
export const contractFromData = (): Contract => { const { profile } = useApp.getState(); if (!profile) throw new Error('Open some data first.'); return suggestContract(profile); };
