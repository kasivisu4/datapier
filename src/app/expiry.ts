// Until when what is published is current: reading it, setting it, and what the data contract suggests.
import { daysAfter, isDay, isExpired, today } from '../core/expiry';
import { newestOf, useContract } from './contracts';
import { loadProducts, useProducts } from './products';
import { useApp, type OpenProduct } from './store';
import { asked, stores } from './workspace';
import type { ProductLine } from '../core/stores';

/** The last day the open Data Product is current. The list is asked for again when it changes, and a version that is open isn't. */
const expiryIn = (product: OpenProduct | null, lines: ProductLine[]): string | undefined => {
  const line = product && lines.find((l) => l.id === product.at.productId);
  return line ? line.expiresOn : product?.kind === 'published' ? product.at.expiresOn : undefined;
};
export function useExpiry() {
  const product = useApp((s) => s.product), lines = useProducts((s) => s.lines), on = expiryIn(product, lines);
  // A draft is not what readers have, so it is never out of date itself.
  return { on, past: product?.kind === 'published' && isExpired(on) };
}

export async function setExpiry(product: string, on: string | null) {
  if (on !== null && !isDay(on)) throw new Error("This isn't a day it can expire on.");
  await stores().metadata.setExpiry(asked(), product, on);
  await loadProducts();
}

/** The day the data contract says the data that is open stops being current, or null: no contract, no such rule, or past already. */
export async function suggestedExpiry(): Promise<string | null> {
  const c = useContract.getState().held?.contract, newest = c?.fresh ? await newestOf(c).catch(() => null) : null;
  const on = newest && daysAfter(newest, c!.fresh!.days);
  return on && on >= today() ? on : null;
}
