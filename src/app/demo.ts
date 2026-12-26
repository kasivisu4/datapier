// The demo: the whole app without an account, on a site that has them. This tab then works as a copy without a Supabase
// project does (app/workspace.ts): one person, one workspace in memory. The address of the project isn't even known to it.
import { productIdIn, shareIdIn } from '../core/share';

/** @guide start 3 Try it without an account
 * On the sign-in screen, click [[Try the demo]]. It opens made-up data in a workspace of your own, as its Owner: change the charts, promote the dashboard, publish it and read it in Brief.
 *
 * Nothing you do there is uploaded or kept, not even in your browser: it is gone when you reload. Sharing links and inviting people need an account. [[Sign in]], at the bottom of the menu, ends the demo, and asks first if you made anything in it.
 */

/** Kept for this tab alone, so a reload is a new demo and another tab still asks for an account. */
const KEY = 'datapier.demo';

function chosen(): boolean {
  try {
    if (sessionStorage.getItem(KEY) !== 'on') return false;
    // Someone who then opens a link they were sent wants that dashboard, which needs an account.
    if (!shareIdIn(location.hash)) {
      // What the last demo published went with it.
      if (productIdIn(location.hash)) history.replaceState(null, '', location.pathname + location.search);
      return true;
    }
    sessionStorage.removeItem(KEY);
  } catch { /* No storage: then there is no demo either. */ }
  return false;
}

/** Decided once, as the page loads: everything else is set up from it. */
export const DEMO = typeof sessionStorage !== 'undefined' && chosen();

/** Both start the page again, so nothing of the one is left in the other. */
export function startDemo() { sessionStorage.setItem(KEY, 'on'); location.reload(); }
export function leaveDemo() {
  sessionStorage.removeItem(KEY);
  history.replaceState(null, '', location.pathname + location.search);
  location.reload();
}
