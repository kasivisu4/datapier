import type { DatasetProfile } from './types';

/** @guide privacy 0
 * Your file is read in the browser tab and stays there. While you work, your account keeps what the dashboard is made of: the names and types of the columns, the charts, the filters, the definitions and the words on it. A filter or a sentence can name a value; rows, results and statistics are never in it.
 *
 * Data leaves only when you do one of these:
 *
 * | You | What is sent | To |
 * | --- | --- | --- |
 * | Use a model on your own computer or network | Names, types and values | That computer |
 * | Use a cloud model | Column names and types. Values only if you allow it | The company behind the model |
 * | Connect [an agent](agents) | Column names, types and counts. Values only if you allow it | The company behind the agent |
 * | [Promote a dashboard](products) | The columns you tick, all rows | The database of your workspace |
 * | [Save a source to the workspace](data#clean-a-source-and-keep-it-in-the-workspace) | All its rows and columns, after your cleaning steps | The private files of your workspace, for you, Engineers and Owners |
 * | [Share a link](share) | A copy of the whole file | The database that holds the links |
 *
 * Your own words are always sent as you typed them, with any values in them.
 */

export type Trust = 'local' | 'cloud';

/** localhost, loopback and private-network addresses count as local. */
export function classifyEndpoint(url: string): Trust {
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return 'cloud';
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return 'local';
  if (host === '::1' || /^127\./.test(host)) return 'local';
  if (/^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) return 'local';
  return 'cloud';
}

/** This computer itself, and nothing else on its network. */
const isLoopback = (url: string) => { try { return /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/.test(new URL(url).hostname); } catch { return false; } };

/**
 * Why a site can fail to reach a server on the same computer that is running fine. Chrome asks before a website may,
 * and a refusal looks to the page like a server that isn't there. Null when that can't be the reason.
 */
export function loopbackHint(error: string, page: string, server: string): string | null {
  // "Failed to fetch" in Chrome, "NetworkError…" in Firefox, "Load failed" in Safari. A question left open times out.
  if (!page.startsWith('https:') || !isLoopback(server) || !/failed to fetch|networkerror|load failed|timed? ?out/i.test(error)) return null;
  return 'If the server is running, Chrome may be keeping this site from reaching your computer. Open the site settings from the icon at the left of the address bar, allow "Local network" or "Apps on device", and try again. Chrome managed by a company may block it altogether: then run DataPier on your own computer.';
}

/**
 * What a model may see about a dataset. Cloud models get column names and types
 * only, unless the user opted in to sharing values.
 */
export function describeForModel(profile: DatasetProfile, opts: { trust: Trust; shareValues: boolean }): string {
  const withValues = opts.trust === 'local' || opts.shareValues;
  const lines = profile.columns.map((c) => {
    if (!withValues) return `- ${c.name} (${c.type})`;
    const bits = [`${c.nullPct.toFixed(1)}% null`, `${c.approx ? '~' : ''}${c.distinct} distinct`];
    if (c.min != null) bits.push(`min ${c.min}`, `max ${c.max}`);
    if (c.top?.length) bits.push(`top: ${c.top.slice(0, 5).map((t) => `"${t.value}"`).join(', ')}`);
    return `- ${c.name} (${c.type}): ${bits.join('; ')}`;
  });
  const header = withValues ? `Table "${profile.table}", ${profile.rows} rows.` : `Table "${profile.table}".`;
  return [header, 'Columns:', ...lines].join('\n');
}

/**
 * An error without what it says about the data, for a model that may not see values: lists of values go, and so
 * does any quoted word or number the caller didn't write itself.
 */
export function withoutValues(error: string, args: unknown): string {
  const said = JSON.stringify(args ?? {});
  return error
    .replace(/((?:categories|values) include): .*$/s, '$1 others, which you may not see.')
    .replace(/"([^"]*)"|'([^']*)'|(?<!\w)-?\d(?:[\d,.]*\d)?/g, (m, a?: string, b?: string) => (said.includes(a ?? b ?? m.replaceAll(',', '')) ? m : '…'));
}
