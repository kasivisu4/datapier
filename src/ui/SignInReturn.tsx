import { useEffect, useState } from 'react';
import { finishSignIn } from '../app/cloud';

// The code in the address works once, and effects run twice in development.
let finishing: Promise<void> | null = null;

/** What the sign-in window shows when it comes back: it finishes, tells the app's window, and closes. */
export function SignInReturn() {
  const [text, setText] = useState('Signing you in…');
  useEffect(() => {
    finishing ??= finishSignIn();
    finishing.then(() => { setText("You're signed in. You can close this window and go back to DataPier."); window.close(); }, (e: Error) => setText(`Sign-in didn't work: ${e.message} Close this window and try again.`));
  }, []);
  return <p className="flex h-full items-center justify-center p-8 text-center text-ink-2" role="status">{text}</p>;
}
