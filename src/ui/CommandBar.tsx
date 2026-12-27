// The prompt bar at the bottom of the canvas. Replies to the latest prompt pop up above it; the whole
// conversation opens on demand. Clicking a chart aims the bar at that chart.
import { useEffect, useMemo, useRef, useState } from 'react';
import { inTalk, isWorking, letGo, stopWork, tileShape, tileSpec, usePack, useApp, useTalk, useTiles } from '../app/store';
import type { ShapeType } from '../core/chartShape';
import { DRAW_OPTIONS } from '../spec/compile';
import { prompt } from '../app/prompt';
import { ChatItemView } from './Chat';
import { RULE_EXAMPLES } from '../core/promptRules';
import { isBlock, type Tile } from '../core/layout';
import { Icon } from './icons';
import { PromptBox } from './PromptBox';
import { cx } from './primitives';


/** @guide start 30 3. Change something
 * - Click the pencil on a chart, and pick another kind or color.
 * - Click a chart, then type `top 10` in the bar at the bottom.
 * - Press [[Undo]] to take back anything.
 */

/** The last reply here that was read, here or in Brief, where what agents did shows too. */
let read: string | null = null;
export const markRead = () => {
  const last = inTalk(useApp.getState().chat, 'brief').at(-1);
  if (last && inTalk([last], 'explore').length) read = last.id;
};

/** The charts @ can name. */
export function useChartNames() {
  const tiles = useTiles(), pack = usePack();
  const brief = useApp((s) => s.history.present.brief);
  return useMemo(() => {
    const titles = new Map(pack.charts(brief).map((c) => [c.id, c.title]));
    return tiles.filter((t) => !isBlock(t)).map((t) => ({ id: t.id, title: tileSpec(t).title || titles.get(t.id) || t.id }));
  }, [tiles, pack, brief]);
}

/** The chart the prompt box is aimed at, in the box, and the way to let go of it. */
export const AimedAt = ({ title }: { title: string }) => (
  <span className="flex h-8 max-w-[40%] shrink-0 items-center gap-1 rounded-full bg-wash px-3 text-[12px] text-ink">
    <span className="truncate" title={title}>{title}</span>
    <button type="button" className="cursor-pointer text-ink-2 hover:text-ink" aria-label="Stop aiming at this chart" onClick={letGo}>✕</button>
  </span>
);

/** What a chart must be able to do before it is offered as an idea. */
const NEEDS: Record<string, (typeof DRAW_OPTIONS)[ShapeType][number]> = { 'top 10': 'topN', 'log scale': 'scale', 'rotate labels': 'labels', 'sort by value': 'sort', 'compared to the average': 'relative', 'highlight the highest': 'labels', 'as dots': 'dots' };
/** A few things to type that this chart can follow. */
function ideasFor(tile: Tile): string[] {
  const type = tileShape(tile)?.type;
  if (!type) return ['as a line', 'as bars', 'hide it'];
  return RULE_EXAMPLES.map((x) => x.say).filter((say) => say !== 'make it readable' && (!NEEDS[say] || DRAW_OPTIONS[type].includes(NEEDS[say]))).slice(0, 6);
}

export function CommandBar() {
  const chat = useTalk('explore');
  const working = useApp(isWorking);
  const workspace = useApp((s) => s.workspace);
  const selected = useApp((s) => s.selectedTile);
  const llmStatus = useApp((s) => s.llmStatus);
  const historyOpen = useApp((s) => s.historyOpen);
  const brief = useApp((s) => s.history.present.brief);
  const pack = usePack();
  const tiles = useTiles();
  const titles = useMemo(() => new Map(pack.charts(brief).map((c) => [c.id, c.title])), [pack, brief]);
  const target = selected ? tiles.find((t) => t.id === selected) : undefined;
  const targetTitle = target ? tileSpec(target).title || titles.get(target.id) || 'this chart' : null;
  const questions = useMemo(() => pack.suggestedQuestions(brief), [pack, brief]);

  const [idle, setIdle] = useState(false);
  // A reply already read doesn't cover the dashboard again.
  const [hiddenFor, setHiddenFor] = useState<string | null>(() => read);
  const hide = (id: string | null) => { read = id; setHiddenFor(id); };
  const replies = useRef<HTMLDivElement>(null);

  // The current exchange: everything after the last thing you typed, or what AI agents did if you typed nothing.
  const lastUser = chat.findLastIndex((c) => c.kind === 'user');
  const byAgents = chat.findIndex((c) => (c.kind === 'run' && c.by) || c.kind === 'open');
  const current = lastUser >= 0 ? chat.slice(lastUser) : byAgents >= 0 ? chat.slice(byAgents) : [];
  const lastId = current.at(-1)?.id;
  const busy = current.some((c) => c.kind === 'run' && c.status === 'running');
  const waiting = current.some((c) => (c.kind === 'run' && c.status === 'proposed') || (c.kind === 'choice' && !c.chosen) || (c.kind === 'open' && c.status === 'waiting'));
  // With the conversation open, replies show there instead of over the canvas.
  const showReplies = current.length > 0 && (hiddenFor !== lastId || busy || waiting) && !historyOpen;
  /** The model answered in its own words, so the chart under them needs no second explanation. */
  const said = current.some((c) => c.kind === 'run' && !!c.message);
  const charts = useChartNames();
  // Build has no prompt box: only what is running or waits for an answer shows there.
  const quiet = workspace === 'build';
  const showIdeas = idle && !working && !showReplies;

  // Keep the newest reply in view: an answer card arrives after the message and would sit below the fold.
  useEffect(() => {
    replies.current?.scrollTo({ top: replies.current.scrollHeight });
  }, [lastId, busy]);

  const send = (t: string) => {
    if (!t.trim()) return;
    void prompt(t.trim(), selected ?? undefined);
    setHiddenFor(null);
  };

  if (quiet && !((busy || waiting) && showReplies)) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 z-[25] bottom-0 flex justify-center px-4 pb-4">
      <div className="pointer-events-auto w-full max-w-[760px]">
        {showReplies && (
          <div ref={replies} className={cx('relative mb-2 max-h-[45vh] space-y-3 overflow-y-auto menu p-4', current[0]?.kind !== 'user' && !busy && !waiting && 'pl-11')}>
            {!busy && !waiting && (
              <button className="absolute left-3 top-3 z-10 flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-xs text-muted hover:bg-wash hover:text-ink" aria-label="Hide reply" onClick={() => hide(lastId ?? null)}>✕</button>
            )}
            {current.map((c) => <ChatItemView key={c.id} item={c} compact said={said} />)}
          </div>
        )}
        {showIdeas && (
          <div className="mb-2 menu p-3">
            <p className="px-1 pb-1 text-[12px] text-muted">{targetTitle ? `Try on "${targetTitle}"` : 'Ask a question'}</p>
            <div className="flex flex-wrap gap-1.5">
              {(target ? ideasFor(target) : questions).map((q) => (
                <button key={q} onMouseDown={(e) => e.preventDefault()} onClick={() => send(q)} className="cursor-pointer rounded-full border border-line px-2.5 py-1 text-[12px] text-ink-2 hover:border-edge hover:text-ink">{q}</button>
              ))}
            </div>
          </div>
        )}
        {!quiet && <PromptBox
          onSend={send} onStop={working ? stopWork : undefined} busy={working} charts={charts} onIdle={setIdle}
          placeholder={targetTitle ? 'Change this chart: "top 10", "log scale"…' : llmStatus === 'ok' ? 'Ask, or change a chart…' : 'Change a chart: "top 10", "as a line"…'}
          start={targetTitle && <AimedAt title={targetTitle} />}
          end={workspace === 'explore' && chat.some((c) => c.kind !== 'note') && (
            <button
              type="button" title="The whole conversation" aria-label="The whole conversation" aria-expanded={historyOpen}
              onClick={() => useApp.setState({ historyOpen: !historyOpen, inspecting: false })}
              className={cx('flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full', historyOpen ? 'bg-wash text-ink' : 'text-ink-2 hover:bg-wash hover:text-ink')}
            >
              <Icon name="history" />
            </button>
          )}
        />}
      </div>
    </div>
  );
}
