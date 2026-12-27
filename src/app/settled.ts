// What is kept of a conversation when the page closes. Pure.
import type { Answer, ChatItem } from './store';

/** The conversation as it reads after a reload: nothing is running any more, and nothing can still be approved. */
export const settledChat = (chat: ChatItem[]): ChatItem[] => chat.map((c) => {
  if (c.kind === 'run' && c.status === 'running') return { ...c, status: 'error', draft: undefined, message: 'Stopped: the page was closed while this was running.' };
  if (c.kind === 'run' && c.status === 'proposed') return { ...c, status: 'discarded' };
  // What a failed run had changed isn't known after a reload, so it can't be sent again safely.
  if (c.kind === 'run' && c.retry) { const { retry: _, ...rest } = c; return rest; }
  // Where a file came from stays readable; the link itself may hold a key.
  if (c.kind === 'open') return { ...c, link: '', status: c.status === 'waiting' ? 'declined' : c.status };
  return c;
});
export const settledAnswers = (answers: Record<string, Answer>): Record<string, Answer> =>
  Object.fromEntries(Object.entries(answers).map(([id, a]) => [id, a.status === 'thinking' ? { ...a, status: 'error', error: 'Stopped: the page was closed while this was running.' } : a]));
