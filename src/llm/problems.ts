// What a model server's refusal means for the person asking, in plain words. The server's own words stay one click away. Pure.
import { loopbackHint } from '../core/privacy';

/** A model server refused, or said nothing. `message` is its own words. */
export class ModelError extends Error {
  constructor(readonly status: number, readonly body: unknown) {
    super(`The model server answered ${status}: ${(typeof body === 'string' ? body : JSON.stringify(body) ?? '').slice(0, 400)}`);
  }
}

const NOT_LOADED = /failed to load|(no|not?) models? (is |are )?(currently )?loaded|model (is )?not loaded|model (was )?unloaded|model has crashed/i;
const NOT_THERE = /model_not_found|model .{0,120}(not found|does not exist)|try pulling/i;
const NO_ROOM = /insufficient (system )?(resources|memory)|out of memory|requires more (system )?memory/i;
const TOO_LONG = /context.{0,12}(length|size|window|overflow)|n_ctx|n_keep|too many tokens|maximum context/i;

/** The server refuses the way a reply was asked for, not what was asked. */
export const refusesFormat = (said: string) => /response_format|json_schema|json_object/i.test(said);
/** Trying another reply format can't help: the model isn't there to answer. */
export const refusesModel = (said: string) => [NOT_LOADED, NOT_THERE, NO_ROOM].some((r) => r.test(said));

const serverName = (url: string) => {
  const port = /:(\d+)(\/|$)/.exec(url)?.[1];
  return port === '1234' || port === '1235' ? 'LM Studio' : port === '11434' ? 'Ollama' : null;
};

/** What went wrong and what to do about it, or null when nothing plainer can be said than the error itself. */
export function plainProblem(e: unknown, { server, page = '' }: { server: string; /** The address DataPier is open at. */ page?: string }): string | null {
  const said = e instanceof Error ? e.message : String(e), name = serverName(server), it = name ?? 'the model server', status = e instanceof ModelError ? e.status : 0;
  if (e instanceof Error && e.name === 'TimeoutError') return 'The model took too long to answer. Try again, or pick a smaller model.';
  if (!status) {
    // "Failed to fetch" in Chrome, "NetworkError…" in Firefox, "Load failed" in Safari: refused, unreachable and blocked by the browser all read the same.
    if (!/failed to fetch|networkerror|load failed|econnrefused|fetch failed/i.test(said)) return null;
    return `DataPier can't reach ${it}. ${loopbackHint(said, page, server) ?? `Check that it is running${name === 'LM Studio' ? ' with CORS turned on' : ' and lets websites call it (CORS)'}, then retry.`}`;
  }
  if (NO_ROOM.test(said)) return `The model is too large for this computer's free memory${name ? ` to load in ${name}` : ''}. Close something, or pick a smaller model.`;
  if (NOT_LOADED.test(said)) return `The model isn't loaded ${name ? `in ${name}` : 'on its server'}. Load it or pick another model.`;
  if (NOT_THERE.test(said)) return `${name ?? 'The model server'} doesn't have this model. ${name === 'Ollama' ? 'Pull it' : 'Download it there'} or pick another model.`;
  if (TOO_LONG.test(said)) return `This question is too long for the model as it is loaded. Load it with a longer context, or pick another model.`;
  if (refusesFormat(said)) return `${name ?? 'The model server'} doesn't accept the reply format DataPier needs from this model. Update ${it}, or pick another model.`;
  if (status === 401 || status === 403) return 'The model server refused the sign-in. Check the API key in the model settings.';
  if (status === 429) return 'The model server is busy, or its limit is reached. Wait a moment, then retry.';
  if (status >= 500) return `Something went wrong inside ${it}. Retry, or restart it.`;
  return null;
}
