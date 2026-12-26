// Ending the demo loses everything done in it, so someone who has done something is asked first.
import { create } from 'zustand';
import { leaveDemo } from './demo';
import { useProducts } from './products';
import { useApp, type State } from './store';

/** Whether anything would be lost: a draft or version made here, a change to the dashboard, or a question. */
export const hasDemoWork = (s: Pick<State, 'history' | 'answers' | 'product'> = useApp.getState(), lines: readonly unknown[] = useProducts.getState().lines): boolean =>
  lines.length > 0 || !!s.product || s.history.past.length > 0 || Object.keys(s.answers).length > 0;

/** Whether the question is on screen. */
export const useLeavingDemo = create<{ asking: boolean }>(() => ({ asking: false }));

/** Every way out of the demo goes through here. */
export function askToLeaveDemo() {
  if (hasDemoWork()) useLeavingDemo.setState({ asking: true });
  else leaveDemo();
}
