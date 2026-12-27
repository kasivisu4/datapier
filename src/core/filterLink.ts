// The dashboard's filters in the page address, so a link reopens the same view. They sit after the #, which browsers
// never send to the web host, and hold only the filters: never rows, results or statistics. Anyone can write an
// address, so reading one trusts nothing in it. Pure: no DOM, no I/O.
import type { Filter } from './filter';
import { filter } from './share';

export const MAX_LINK_FILTERS = 20;
/** Most characters the filters may take in an address: longer ones are cut short by chat apps and mail. */
export const MAX_LINK_CHARS = 4000;

const toBase64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64 = (text: string) => new TextDecoder().decode(Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

/** An address's parts: what it opens ("#product=…", or '') and its filters as written, or null. */
export function splitHash(hash: string): { opens: string; filters: string | null } {
  const parts = hash.replace(/^#/, '').split('&').filter(Boolean);
  const at = parts.find((p) => p.startsWith('f='));
  const opens = parts.filter((p) => !p.startsWith('f=')).join('&');
  return { opens: opens && `#${opens}`, filters: at ? at.slice(2) : null };
}

/** The address for what is open and these filters. `null` leaves the filters out; [] says "none". */
export function linkHash(opens: string, filters: readonly Filter[] | null): string {
  if (!filters) return opens;
  return `${opens ? `${opens}&` : '#'}f=${toBase64(JSON.stringify(filters))}`;
}

/** The filters an address carries, or null when it carries none that can be read. */
export function readFilters(hash: string): Filter[] | null {
  const written = splitHash(hash).filters;
  if (written === null || written.length > MAX_LINK_CHARS) return null;
  try {
    const list: unknown = JSON.parse(fromBase64(written));
    if (!Array.isArray(list) || list.length > MAX_LINK_FILTERS) return null;
    const read = list.map((x) => filter.parse(x));
    return read.every((r) => r.ok) ? read.map((r) => (r as { value: Filter }).value) : null;
  } catch {
    return null;
  }
}

/** The filters an address may hold, and how many are left out: the private ones, and any past what fits. */
export function forAddress(filters: readonly Filter[], isPrivate: (f: Filter) => boolean): { filters: Filter[]; leftOut: number } {
  const out: Filter[] = [];
  for (const f of filters) {
    if (isPrivate(f) || out.length === MAX_LINK_FILTERS || linkHash('', [...out, f]).length > MAX_LINK_CHARS) continue;
    out.push(f);
  }
  return { filters: out, leftOut: filters.length - out.length };
}
