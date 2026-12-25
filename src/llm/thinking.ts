// A model's thinking, kept apart from its answer. Pure: no DOM, no I/O, so it is tested on its own.
//
// OpenAI-compatible servers give reasoning in one of two ways:
// - a separate field on the message or stream delta: `reasoning_content` (LM Studio, DeepSeek, vLLM) or
//   `reasoning` (Ollama, OpenRouter);
// - `<think>…</think>` at the start of `content` (Qwen and DeepSeek-style models on plainer servers). Some
//   chat templates open the tag in the prompt, so the reply starts mid-thought and only `</think>` shows.
// Either way the thinking never reaches the answer text, so it is never parsed as JSON, a Brief edit or SQL.

const OPEN = '<think>';
const CLOSE = '</think>';

/** One message, or one stream delta, as a server sends it. */
export interface ReplyPart {
  content?: unknown;
  reasoning_content?: unknown;
  reasoning?: unknown;
}

export interface Split {
  answer: string;
  /** Empty when the model gave none. */
  thinking: string;
  /** Reasoning from a separate field rather than tags. A server may put the whole reply there. */
  fieldThinking: string;
  /** From the first thought to the first word of the answer, when it was streamed. */
  thinkingMs?: number;
}

/** The longest end of `text` that could be the start of `tag`: held back until the next chunk says. */
const partialTail = (text: string, tag: string) => {
  for (let n = Math.min(tag.length - 1, text.length); n > 0; n--) if (tag.startsWith(text.slice(-n))) return n;
  return 0;
};

/** Takes a reply chunk by chunk (or whole, as one chunk) and splits thinking from the answer, even when a tag is cut between chunks. */
export function thinkingSplitter(now: () => number = () => performance.now()) {
  let state: 'start' | 'think' | 'answer' = 'start';
  let pending = '';
  let tagged = '';
  let field = '';
  let answer = '';
  let firstThought: number | undefined;
  let lastThought: number | undefined;
  let answered: number | undefined;

  const thought = () => {
    const t = now();
    firstThought ??= t;
    lastThought = t;
  };

  const content = (text: string) => {
    pending += text;
    for (;;) {
      if (state === 'start') {
        const lead = pending.trimStart();
        if (lead.startsWith(OPEN)) {
          state = 'think';
          pending = lead.slice(OPEN.length);
          continue;
        }
        if (OPEN.startsWith(lead)) return; // only whitespace or part of "<think>" so far
        state = 'answer';
        continue;
      }
      if (state === 'think') {
        const end = pending.indexOf(CLOSE);
        if (end >= 0) {
          tagged += pending.slice(0, end);
          pending = pending.slice(end + CLOSE.length);
          thought();
          state = 'answer';
          continue;
        }
        const keep = partialTail(pending, CLOSE);
        if (pending.length > keep) {
          tagged += pending.slice(0, pending.length - keep);
          thought();
        }
        pending = pending.slice(pending.length - keep);
        return;
      }
      if (pending.trim() && answered === undefined && firstThought !== undefined) answered = now();
      answer += pending;
      pending = '';
      return;
    }
  };

  return {
    push(part: ReplyPart) {
      const r = typeof part.reasoning_content === 'string' ? part.reasoning_content : typeof part.reasoning === 'string' ? part.reasoning : '';
      if (r) {
        field += r;
        thought();
      }
      if (typeof part.content === 'string' && part.content) content(part.content);
    },
    /** The answer as far as it has come, without any thinking. */
    soFar: () => answer,
    /** `timed`: the reply came in chunks, so how long the thinking took is known. */
    done(timed = false): Split {
      // A reply cut off while thinking: what came is thinking, and there is no answer.
      if (state === 'think') tagged += pending;
      else answer += pending;
      pending = '';
      // The tag opened in the prompt: everything before a lone "</think>" was thinking.
      if (!tagged && !answer.includes(OPEN) && answer.includes(CLOSE)) {
        const end = answer.indexOf(CLOSE);
        tagged = answer.slice(0, end);
        answer = answer.slice(end + CLOSE.length);
      }
      const thinking = [field.trim(), tagged.trim()].filter(Boolean).join('\n\n');
      const end = answered ?? lastThought;
      return {
        answer: answer.trim(),
        thinking,
        fieldThinking: field.trim(),
        thinkingMs: timed && thinking && firstThought !== undefined && end !== undefined ? end - firstThought : undefined,
      };
    },
  };
}

/** A whole (not streamed) message, split. */
export function splitThinking(message: ReplyPart): Split {
  const s = thinkingSplitter();
  s.push(message);
  return s.done();
}

/** Reads a server-sent event stream of chat completion chunks into one completion, splitting thinking as it goes. */
export function streamReader(now: () => number = () => performance.now()) {
  const split = thinkingSplitter(now);
  let buffer = '';
  let last: Record<string, any> = {};
  let finish: unknown = null;
  let usage: unknown;
  let error: unknown;
  let content = '';
  let reasoning = '';

  const line = (l: string) => {
    if (!l.startsWith('data:')) return;
    const data = l.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let chunk: any;
    try { chunk = JSON.parse(data); } catch { return; }
    if (chunk.error) error = chunk.error;
    last = chunk;
    if (chunk.usage) usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finish = choice.finish_reason;
    const d = choice.delta;
    if (!d) return;
    split.push(d);
    if (typeof d.content === 'string') content += d.content;
    if (typeof d.reasoning_content === 'string') reasoning += d.reasoning_content;
    else if (typeof d.reasoning === 'string') reasoning += d.reasoning;
  };

  return {
    push(text: string) {
      buffer += text;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      lines.forEach(line);
    },
    /** The answer as far as it has come. */
    soFar: () => split.soFar(),
    /** The completion as a non-streamed reply would have looked (word for word, tags and all), and its thinking apart. */
    done(): { body: Record<string, unknown>; split: Split } {
      if (buffer) line(buffer);
      buffer = '';
      const s = split.done(true);
      const message: Record<string, unknown> = { role: 'assistant', content };
      if (reasoning) message.reasoning_content = reasoning;
      const body: Record<string, unknown> = {
        id: last.id, object: 'chat.completion', model: last.model,
        choices: [{ index: 0, message, finish_reason: finish }],
        ...(usage ? { usage } : {}),
        ...(error ? { error } : {}),
      };
      return { body, split: s };
    },
  };
}
