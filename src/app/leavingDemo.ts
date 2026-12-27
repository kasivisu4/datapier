// Ending the demo starts the page again and loses everything in it, so it is always asked about first.
import { create } from 'zustand';

/** Whether the question is on screen. Only its answer (ui/LeaveDemo.tsx) ends the demo. */
export const useLeavingDemo = create<{ asking: boolean }>(() => ({ asking: false }));

/** Every way out of the demo goes through here. */
export const askToLeaveDemo = () => useLeavingDemo.setState({ asking: true });
