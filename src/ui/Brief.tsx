// Brief: the dashboard to read, and a question asked about it. The answer comes with its own chart, beside the dashboard
// (below it, as a sheet, only on a narrow screen), never over it. Everything behind an answer is one click away, folded.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { answerTileId, ask, askAgain, brief as currentBrief, isWorking, openAnswers, stopWork, usePack, useApp, useTalk, useTiles, type Answer, type ChatItem } from '../app/store';
import { prompt, retry } from '../app/prompt';
import { isChecked } from '../app/products';
import { useWorkspace } from '../app/person';
import { SendToBuild, SinceLastVisit, useCanSend, YourQuestions } from './ReaderNews';
import { field } from './startStyle';
import { TrustLine, useAnswerTrust } from './Trust';
import { run } from '../tools';
import { nextQuestions } from '../llm/turns';
import { starterQuestions } from '../llm/skills';
import { dataThrough } from '../core/freshness';
import { AnswerRows, ChatItemView, Maturing, OpenCard, Proposal, SentPrompts, Thoughts, TryAgain, UndoneMark, Why, withoutUndoHint, type RunItem } from './Chat';
import { AutoChart, ForecastChart } from './Charts';
import { AimedAt, markRead, useChartNames } from './CommandBar';
import { Dashboard, FilterBar } from './Dashboard';
import { ErrorBoundary } from './ErrorBoundary';
import { Mark, MyAvatar } from './People';
import { PromptBox } from './PromptBox';
import { AnswerSource } from './SqlBlock';
import { Divider, useSplit } from './split';
import { Words } from './Words';
import { Button, cx } from './primitives';
import { useWidth } from './width';

/** @guide start 35 Just ask
 * In [[Brief]], type a question in the box floating at the bottom of the dashboard. The answers open beside it: a few words with one chart. Drag the line between them to share the room. On a narrow screen they open below the dashboard instead. [[Hide answers]], or Esc, gives the dashboard the full width again.
 *
 * **Worked on** under the question opens the steps, the SQL and what the model was sent. If something didn't work, [[Why]] opens the exact reason. While it works, the send button is **Stop**: it puts back anything half done.
 *
 * "Only Enterprise" in a question narrows that answer, and the answer says so. The dashboard stays as it is. If you ask to filter the dashboard itself, you confirm it first.
 *
 * Every answer says **Draft — not verified**: nobody has checked it yet. It also says how many of the definitions it rests on are only assumed.
 *
 * In a published version, a question Brief can't answer can go to the people who made it: [[Send to Build]], under what it said. [Their answer](products#readers-questions) shows under **Your questions**.
 *
 * Under its chart, [[Pin]] keeps the chart on the dashboard. To ask about one chart, point at it and choose [[Ask about this]].
 */

interface Turn { id: string; question: string; items: ChatItem[] }

/** The conversation as questions, each with everything that came of it. What happened before the first one isn't an answer to anything. */
function turnsOf(chat: ChatItem[]): Turn[] {
  const out: Turn[] = [];
  for (const c of chat) {
    if (c.kind === 'user') out.push({ id: c.id, question: c.text, items: [] });
    else if (out.length) out.at(-1)!.items.push(c);
    // What an agent did shows even when nothing was asked here.
    else if ((c.kind === 'run' && c.by) || c.kind === 'open') out.push({ id: c.id, question: '', items: [c] });
  }
  return out;
}

const isBusy = (t: Turn | undefined, answers: Record<string, Answer>) =>
  !!t?.items.some((c) => (c.kind === 'run' && c.status === 'running') || (c.kind === 'answer' && answers[c.answerId]?.status === 'thinking'));

/** Something that stops until a person answers it. */
const isWaiting = (c: ChatItem) => (c.kind === 'run' && c.status === 'proposed') || (c.kind === 'choice' && !c.chosen) || (c.kind === 'open' && c.status === 'waiting');

/** The dashboard, to read, with the whole width. A question opens the answers beside it (below on a narrow screen); they fold away again. */
export function Brief() {
  const chat = useTalk('brief');
  const answers = useApp((s) => s.answers);
  const focus = useApp((s) => s.focus);
  const wanted = useApp((s) => s.answersOpen);
  const open = wanted && !focus;
  const [frame, width] = useWidth<HTMLDivElement>();
  const split = useSplit(width);
  const turns = useMemo(() => turnsOf(chat), [chat]);
  const working = useApp(isWorking), last = turns.at(-1);
  // Asked while a prompt in Explore is worked on, a question waits its turn.
  const busy = isBusy(last, answers) || (working && !!last && !last.items.length);
  // The first question opens them, wherever it was asked from: here, or by an agent.
  const before = useRef(turns.length);
  useEffect(() => {
    if (!before.current && turns.length) openAnswers(true);
    before.current = turns.length;
  }, [turns.length]);
  const send = (text: string) => { const aimed = useApp.getState().selectedTile ?? undefined; openAnswers(true); void prompt(text, aimed); };
  const beside = open && split.side === 'right';
  const floating = !open && !focus;
  // The floating ask box covers the bottom of the dashboard: the page keeps that much room under its end.
  const [bar, barHeight] = useHeight<HTMLDivElement>(floating);
  return (
    <div ref={frame} className={cx('relative flex min-h-0 min-w-0 flex-1', beside ? 'flex-row' : 'flex-col')}>
      <div data-brief-page className="min-h-0 min-w-0 flex-1 overflow-y-auto px-(--pad) pt-(--pad)" style={{ '--pad': width < 640 ? '16px' : width < 1000 || beside ? '28px' : '48px', paddingBottom: floating ? barHeight + 16 : undefined } as CSSProperties}>
        <ErrorBoundary label="Since your last visit"><SinceLastVisit /></ErrorBoundary>
        <ErrorBoundary label="The dashboard"><Dashboard reading /></ErrorBoundary>
        <ErrorBoundary label="Your questions"><YourQuestions /></ErrorBoundary>
      </div>
      {open ? (
        <>
          <Divider side={split.side} share={split.share} resize={split.resize} />
          <aside data-answers={split.side} aria-label="Questions and answers" className="@container flex min-h-0 min-w-0 shrink-0 flex-col bg-reading" style={{ flexBasis: `${split.share * 100}%` }}>
            <ErrorBoundary label="Questions and answers"><Answers turns={turns} busy={busy} onSend={send} /></ErrorBoundary>
          </aside>
        </>
      ) : floating && <AskBar ref={bar} empty={!turns.length} busy={busy} waiting={chat.some(isWaiting)} onSend={send} />}
    </div>
  );
}

/** An element's height, followed as it changes. 0 while `on` is false or it isn't drawn. */
function useHeight<T extends HTMLElement>(on: boolean): [(el: T | null) => void, number] {
  const [el, setEl] = useState<T | null>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!on || !el) { setHeight(0); return; }
    const seen = new ResizeObserver(() => setHeight(el.offsetHeight));
    seen.observe(el);
    return () => seen.disconnect();
  }, [el, on]);
  return [setEl, height];
}

/** The prompt box, the same whether it stands under the dashboard or under the answers. */
function Ask({ busy: here, onSend, autoFocus }: { busy: boolean; onSend: (q: string) => void; autoFocus?: boolean }) {
  const busy = useApp(isWorking) || here;
  const fileName = useApp((s) => s.fileName), built = useApp((s) => s.built), selected = useApp((s) => s.selectedTile);
  const charts = useChartNames();
  const aimed = charts.find((c) => c.id === selected);
  return <PromptBox onSend={onSend} onStop={busy ? stopWork : undefined} busy={busy || !built} charts={charts} autoFocus={autoFocus} start={aimed && <AimedAt title={aimed.title} />} placeholder={aimed ? 'Ask about this chart…' : `Ask ${fileName || 'this data'}…`} />;
}

/** The answers folded away: only the box to ask in, a card floating over the bottom of the dashboard. */
function AskBar({ ref, empty, busy, waiting, onSend }: { ref: (el: HTMLDivElement | null) => void; empty: boolean; busy: boolean; waiting: boolean; onSend: (q: string) => void }) {
  const built = useApp((s) => s.built);
  return (
    <div ref={ref} data-ask-bar className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-4 pb-4">
      <div className="ask-float pointer-events-auto mx-auto w-full max-w-[760px] space-y-2.5 rounded-[20px] border border-line bg-reading/95 p-3 backdrop-blur-sm">
        {(waiting || busy) && <p className="text-center text-[13px] text-ink-2">{waiting ? 'Something waits for your answer.' : 'Working on your question…'} <button className="cursor-pointer font-medium text-ink underline decoration-edge underline-offset-2 hover:decoration-ink" onClick={() => openAnswers(true)}>Show</button></p>}
        {empty && built && <Starters onAsk={onSend} line />}
        <Ask busy={busy} onSend={onSend} />
      </div>
    </div>
  );
}

function Answers({ turns, busy, onSend: send }: { turns: Turn[]; busy: boolean; onSend: (q: string) => void }) {
  const chat = useTalk('brief');
  const profile = useApp((s) => s.profile);
  const built = useApp((s) => s.built);
  const brief = useApp((s) => s.history.present.brief);
  const empty = turns.length === 0;
  const scroller = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  // A new question goes to the bottom; an answer being written keeps it there unless the person scrolled up to read.
  useEffect(() => {
    follow.current = true;
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [turns.length]);
  useEffect(() => {
    if (!column.current) return;
    const seen = new ResizeObserver(() => { if (follow.current) scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); });
    seen.observe(column.current);
    return () => seen.disconnect();
  }, []);

  // Marked as it is read, not on leaving: the dashboard's prompt bar looks before this screen is gone.
  useEffect(() => { if (!busy) markRead(); }, [chat, busy]);

  const through = dataThrough(brief, profile);
  const icon = 'flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-ink-2 hover:bg-wash hover:text-ink';
  return (
    <>
      <header className="flex h-10 shrink-0 items-center gap-1 pl-4 pr-2">
        <h2 className="flex-1 truncate text-[13px] font-medium">Questions and answers</h2>
        <button className={icon} onClick={() => openAnswers(false)} aria-label="Fold the answers" title="Fold the answers (Esc)">✕</button>
      </header>
      <div
        ref={scroller} className={cx('min-h-0 flex-1 overflow-y-auto', empty && 'flex flex-col')}
        onScroll={(e) => { const x = e.currentTarget; follow.current = x.scrollHeight - x.scrollTop - x.clientHeight < 80; }}
      >
        <div ref={column} className={cx('mx-auto w-full max-w-[760px] px-4 @md:px-6', empty && 'my-auto')}>
          {empty ? (
            // Nothing asked yet: the question, the box and where to start, together in the middle of the pane.
            <div data-answers-empty className="py-6 text-center">
              <p className="text-balance text-[20px] font-semibold leading-tight tracking-[-0.02em]">What do you want to know?</p>
              {through && <p className="mt-2 text-[13px] text-muted">Data through {through}</p>}
              <div className="mt-5 space-y-3 text-left"><FilterBar tiles={[]} asked /><Ask busy={busy} onSend={send} autoFocus /></div>
              {built && <div className="mt-4"><Starters onAsk={send} /></div>}
            </div>
          ) : (
            <div className="space-y-10 pb-8 pt-4">
              {turns.map((t, i) => <TurnView key={t.id} turn={t} last={i === turns.length - 1} busy={i === turns.length - 1 && busy} onAsk={send} asked={turns.map((x) => x.question)} />)}
            </div>
          )}
        </div>
      </div>
      {!empty && (
        <div className="mx-auto w-full max-w-[760px] shrink-0 space-y-3 px-4 pb-4 pt-1 @md:px-6">
          <FilterBar tiles={[]} asked />
          <Ask busy={busy} onSend={send} autoFocus />
        </div>
      )}
    </>
  );
}

const Chip = ({ onClick, children }: { onClick: () => void; children: string }) => (
  <button onClick={onClick} className="cursor-pointer rounded-2xl border border-line bg-panel px-3 py-1.5 text-left text-[13px] text-ink-2 transition-colors duration-[120ms] hover:border-edge hover:text-ink">{children}</button>
);

/** Asked once per data and model, however often this screen opens. */
const suggested = new Map<string, Promise<string[]>>();
/** How long to wait for a model's questions before showing the ones that need none. */
const PATIENCE = 6000;

/** Three questions to begin with: the model's when one is connected, else the ones that come with this kind of data. */
function Starters(props: Parameters<typeof OwnStarters>[0]) {
  return useApp((s) => !!s.product) ? <Kept {...props} /> : <OwnStarters {...props} />;
}

/** The questions kept with the open Data Product. They need no model; one of the reader's own does. */
function Kept({ line = false }: { line?: boolean }) {
  const questions = useApp((s) => s.reviewed), status = useApp((s) => s.llmStatus);
  const connect = <button className="cursor-pointer text-ink underline decoration-edge underline-offset-2 hover:decoration-ink" onClick={() => useApp.setState({ settingsOpen: true })}>connect a model</button>;
  return (
    <div className="space-y-3">
      {!!questions.length && <div className={cx('flex min-h-8 flex-wrap justify-center gap-2', line && 'h-9 overflow-hidden')} aria-label="Questions with a checked answer">{questions.map((q) => <Chip key={q.id} onClick={() => void run('product.ask', { question: q.id })}>{q.question}</Chip>)}</div>}
      {status === 'offline' && <p className="text-center text-[13px] text-muted">{questions.length ? <>These need no model. To ask your own, {connect}.</> : <>No questions come with this dashboard. To ask your own, {connect}.</>}</p>}
      {status === 'offline' && !line && <AskEngineers />}
    </div>
  );
}

/** Without a model a reader can still ask the people who made it. */
function AskEngineers() {
  const can = useCanSend(), [text, setText] = useState('');
  if (!can) return null;
  return (
    <div className="mx-auto max-w-md space-y-2 text-left">
      <label className="block text-[13px] font-medium">Ask the Engineers<textarea value={text} maxLength={1000} rows={2} onChange={(e) => setText(e.target.value)} className={cx(field, 'mt-1.5 h-16! py-1.5 font-normal')} /></label>
      <SendToBuild question={text} />
    </div>
  );
}

function OwnStarters({ onAsk, line = false }: { onAsk: (q: string) => void; /** In one line: the dashboard over them needs the height. Without a model, the line says what is missing instead. */ line?: boolean }) {
  const status = useApp((s) => s.llmStatus);
  const llm = useApp((s) => s.llm);
  const profile = useApp((s) => s.profile);
  const brief = useApp((s) => s.history.present.brief);
  const pack = usePack();
  const own = useMemo(() => pack.suggestedQuestions(brief).slice(0, 3), [pack, brief]);
  const [shown, setShown] = useState<string[] | null>(null);
  useEffect(() => {
    if (status === 'offline' || !profile) { setShown(own); return; }
    let alive = true;
    setShown(null);
    const settle = (q: string[]) => { if (alive) { alive = false; setShown(q.length ? q : own); } };
    const late = setTimeout(() => settle(own), PATIENCE);
    if (status === 'ok') {
      const key = `${profile.fingerprint} ${llm.model}`;
      const asked = suggested.get(key) ?? starterQuestions(llm, pack, currentBrief(), profile);
      suggested.set(key, asked);
      asked.then(settle, () => { suggested.delete(key); settle(own); });
    }
    return () => { alive = false; clearTimeout(late); };
    // The questions are chosen once per data and model; a definition changing under them doesn't ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, llm.model, profile?.fingerprint, pack]);
  return (
    <div className="space-y-3">
      {!(line && status === 'offline') && <div className={cx('flex min-h-8 flex-wrap justify-center gap-2', line && 'h-8 overflow-hidden')} aria-label="Questions to start with">
        {shown ? shown.map((q) => <Chip key={q} onClick={() => (status === 'offline' ? useApp.setState({ settingsOpen: true }) : onAsk(q))}>{q}</Chip>) : [44, 52, 40].map((w) => <span key={w} aria-hidden className="shimmer h-8 rounded-2xl" style={{ width: w * 4 }} />)}
      </div>}
      {status === 'offline' && (
        <p className="text-center text-[13px] text-muted">
          Answers need a model. <button className="cursor-pointer text-ink underline decoration-edge underline-offset-2 hover:decoration-ink" onClick={() => useApp.setState({ settingsOpen: true })}>Connect a model</button>
        </p>
      )}
    </div>
  );
}

function TurnView({ turn, last, busy, onAsk, asked }: { turn: Turn; last: boolean; busy: boolean; onAsk: (q: string) => void; asked: string[] }) {
  const answers = useApp((s) => s.answers);
  const fileName = useApp((s) => s.fileName);
  const pack = usePack();
  const brief = useApp((s) => s.history.present.brief);
  const runs = turn.items.filter((c): c is RunItem => c.kind === 'run');
  const given = turn.items.flatMap((c) => (c.kind === 'answer' && answers[c.answerId] ? [answers[c.answerId]] : []));
  const done = given.filter((a) => a.status === 'done');
  const answer = done.at(-1);
  const asks = given.at(-1)?.status === 'clarify' ? given.at(-1) : undefined;
  const failed = !answer && !asks ? given.findLast((a) => a.status === 'error') : undefined;
  const failedItem = failed && turn.items.find((c) => c.kind === 'answer' && c.answerId === failed.id)?.id;
  const reply = runs.at(-1);
  const words = reply?.status === 'running' ? reply.draft : reply?.message;
  const product = useApp((s) => !!s.product), kept = useApp((s) => s.reviewed);
  const suggestions = useMemo(() => {
    const model = reply?.next ?? [];
    // A Data Product's own questions come first: their answers were checked.
    if (product) return [...kept.map((q) => q.question).filter((q) => !asked.includes(q)), ...model].slice(0, 3);
    return model.length ? model : nextQuestions(pack.suggestedQuestions(brief), asked, 2);
  }, [reply?.next, pack, brief, asked, product, kept]);

  return (
    <article>
      {turn.question && (
        <div className="flex items-start justify-end gap-2.5">
          <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-[20px] bg-rail px-4 py-2.5 text-[15px] leading-6">{turn.question}</p>
          <span className="mt-2 @max-lg:hidden"><MyAvatar size={28} /></span>
        </div>
      )}
      <div className="mt-5 flex items-start gap-3" aria-live={last ? 'polite' : undefined} aria-busy={busy}>
        <span className="@max-lg:hidden"><Mark size={28} label="DataPier" /></span>
        <div className="min-w-0 flex-1 space-y-4 pt-0.5">
          {busy ? <p className="working w-fit text-[14px]">{reply?.step ? `Working on ${fileName}…` : `Reading ${fileName}…`}</p> : <WorkedOn turn={turn} runs={runs} answers={given} shown={answer} />}
          {reply?.by && <p className="text-[12px] text-muted">{reply.by}</p>}
          {words && (reply?.status === 'error'
            ? <p className="text-[15px] leading-7 text-bad">{words}</p>
            : <div className={cx(reply?.undone && 'text-muted')}><Words text={reply?.undone ? withoutUndoHint(words) : words} className="text-[15px] leading-7" />{reply?.undone && <UndoneMark />}</div>)}
          {busy && answer && !words && <div aria-hidden className="space-y-2.5 py-1"><span className="shimmer block h-3.5 w-full rounded" /><span className="shimmer block h-3.5 w-2/3 rounded" /></div>}
          {!busy && reply?.retry && <TryAgain item={reply.id} onRetry={() => retry(reply.id)} />}
          {!busy && <Why text={reply?.why} />}
          {turn.items.map((c) => {
            if (c.kind === 'note') return <p key={c.id} className={cx('text-[15px] leading-7', c.undone && 'text-muted')}>{c.undone ? withoutUndoHint(c.text) : c.text}{c.undone && <UndoneMark />}</p>;
            if (c.kind === 'choice') return <ChatItemView key={c.id} item={c} />;
            if (c.kind === 'open') return <OpenCard key={c.id} item={c} />;
            if (c.kind === 'run' && c.proposal && c.status !== 'running' && c.status !== 'done') return <Proposal key={c.id} item={c} />;
            return null;
          })}
          {asks?.plan && (
            <div>
              <p className="text-[15px] leading-7">{asks.plan.clarify_question || 'Which do you mean?'}</p>
              <div className="mt-2 flex flex-wrap gap-2">{asks.plan.options.map((o) => <Button key={o.label} size="sm" onClick={() => void ask(o.question, { noClarify: true })}>{o.label}</Button>)}</div>
            </div>
          )}
          {failed && <div><p className="text-[14px] text-bad">{failed.error}</p>{failed.retry && failedItem && <TryAgain item={failedItem} onRetry={() => askAgain(failed.id)} />}<Why text={failed.why} /></div>}
          {answer && <AnswerChart answer={answer} says={!words && !busy} busy={busy} />}
          {!busy && answer && <Trust answer={answer} />}
          {!busy && turn.question && !answer?.keptAs && <SendToBuild question={turn.question} />}
          {!busy && last && suggestions.length > 0 && (answer || reply?.status === 'done') && (
            <div className="flex flex-wrap items-center gap-2 pt-1" aria-label="Ask next">
              {suggestions.map((q) => <Chip key={q} onClick={() => onAsk(q)}>{q}</Chip>)}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

/** The steps, the SQL and what the model was sent, folded into one line. Nothing when the reply took none. */
function WorkedOn({ turn, runs, answers, shown }: { turn: Turn; runs: RunItem[]; answers: Answer[]; shown?: Answer }) {
  const fileName = useApp((s) => s.fileName);
  const calls = runs.flatMap((r) => r.calls);
  const earlier = answers.filter((a) => a !== shown && a.status === 'done');
  if (!calls.length && !answers.length && !runs.length) return null;
  const sql = shown?.plan?.sql;
  // An answer made without a run has its own record of what was sent.
  const ids = runs.length ? runs.map((r) => r.id) : answers.map((a) => a.id);
  return (
    <details key={turn.id} className="group/work text-[13px]">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-muted hover:text-ink-2">
        <span aria-hidden className="transition-transform duration-150 group-open/work:rotate-90">▸</span>
        Worked on {fileName}{sql && ` · ${earlier.length + 1} ${earlier.length ? 'queries' : 'query'}`}
      </summary>
      <div className="mt-2 space-y-2 border-l border-line pl-3">
        {calls.length > 0 && (
          <ol className="space-y-1 text-[12px] text-ink-2">
            {calls.map((x, i) => <li key={i} className={cx(!x.ok && 'text-bad', x.note && x.ok && 'text-muted')}>{x.label ?? x.tool}{x.note && ` (${x.note})`} <span className="font-mono text-[11px] text-muted">{x.tool}</span></li>)}
          </ol>
        )}
        {sql && <AnswerSource spec={shown?.spec} sql={sql} />}
        {earlier.map((a) => <details key={a.id}><summary className="cursor-pointer text-[12px] text-muted">Also ran: {a.plan?.title || a.question}</summary><AnswerSource spec={a.spec} sql={a.plan!.sql} className="mt-1" /></details>)}
        {ids.map((id) => <div key={id} className="space-y-1.5"><Thoughts run={id} /><SentPrompts run={id} /></div>)}
      </div>
    </details>
  );
}

/** The answer's one chart, in a card under its words. The dashboard is beside it already, so all there is to do is keep it there. */
function AnswerChart({ answer: a, says, busy }: { answer: Answer; /** Its words are still being written: nothing to keep yet. */ busy: boolean; /** Nothing else says what the answer is, so its own explanation does. */ says: boolean }) {
  const [ref, width] = useWidth<HTMLDivElement>(660);
  const pinned = useTiles().some((t) => t.id === answerTileId(a.id));
  const plan = a.plan!;
  const link = 'cursor-pointer text-[13px] font-medium text-ink hover:underline hover:underline-offset-2';
  // Only someone working on a draft keeps questions in it, not someone previewing it.
  const keeps = useApp((s) => s.product?.kind === 'draft') && !useWorkspace((s) => s.asViewer), kept = useApp((s) => s.reviewed.some((q) => q.id === a.id || q.id === a.keptAs));
  return (
    <figure className="rise">
      {says && plan.explanation && <p className="mb-3 text-[15px] leading-7">{plan.explanation}</p>}
      <div className="card">
      <div className="p-4">
      <figcaption className="mb-3 text-[13px] font-semibold">{plan.title || a.question}{a.forecast && <span className="ml-2 rounded border border-dashed border-ink px-1.5 text-[11px] font-medium">Predicted</span>}</figcaption>
      <div ref={ref} className="overflow-x-auto">
        {a.forecast ? <ForecastChart forecast={a.forecast} height={220} /> : <AutoChart rows={a.rows!} columns={a.columns!} kind={plan.chart} width={width} height={240} />}
      </div>
      {a.forecast && <p className="mt-1 text-[12px] text-muted">{a.forecast.test}</p>}
      <Maturing sql={plan.sql} rows={a.rows} columns={a.columns} />
      <AnswerRows answer={a} className="mt-1 text-[12px]" />
      </div>
      {!busy && !a.forecast && <div className="border-t border-line px-4 py-2.5">
        {pinned ? <span className="text-[13px] text-muted">Pinned to dashboard</span> : <button className={link} title="Keep this chart on the dashboard" onClick={() => void run('layout.pinAnswer', { answer: a.id })}>Pin</button>}
        {keeps && (kept ? <span className="ml-4 text-[13px] text-muted">Kept for readers</span> : <button className={cx(link, 'ml-4 disabled:cursor-default disabled:text-muted disabled:no-underline')} disabled={!a.spec} title={a.spec ? 'Readers can ask this without a model, once an Engineer has checked it' : "It was written as SQL, so it can't be part of a Data Product"} onClick={() => void run('product.keepQuestion', { answer: a.id })}>Keep for readers</button>)}
      </div>}
      </div>
    </figure>
  );
}

/** How far to trust it, in one quiet line: nobody has verified it, and what it takes for granted. */
function Trust({ answer: a }: { answer: Answer }) {
  const [open, setOpen] = useState(false);
  const profile = useApp((s) => s.profile);
  const brief = useApp((s) => s.history.present.brief);
  const product = useApp((s) => s.product), trust = useAnswerTrust(a);
  const uses = (a.uses ?? []).map((u) => (isChecked(product, u.id) ? { ...u, status: 'confirmed' } : u));
  const assumed = uses.filter((u) => u.status !== 'confirmed').length;
  const through = dataThrough(brief, profile);
  return (
    <footer className="text-[12px] text-muted">
      <p>
        <TrustLine trust={trust} through={through} />
        {uses.length > 0 && <> · <button aria-expanded={open} className="cursor-pointer underline decoration-edge underline-offset-2 hover:text-ink" onClick={() => setOpen(!open)}>{assumed ? `${assumed} assumed ${assumed === 1 ? 'definition' : 'definitions'}` : `${uses.length} confirmed ${uses.length === 1 ? 'definition' : 'definitions'}`}</button></>}
        {through && trust.kind !== 'verified' && <> · Data through {through}</>}
      </p>
      {open && <ul className="mt-1.5 space-y-0.5 text-ink-2">{uses.map((u) => <li key={u.id}>{u.label}: {u.value} <span className={u.status === 'confirmed' ? 'text-good' : 'text-warn'}>({u.status})</span></li>)}</ul>}
    </footer>
  );
}
