// Asked before the demo ends. One dialog for every way out (app/leavingDemo.ts).
import { leaveDemo } from '../app/demo';
import { useLeavingDemo } from '../app/leavingDemo';
import { Dialog } from './Dialog';
import { Button } from './primitives';

export function LeaveDemoDialog() {
  const asking = useLeavingDemo((s) => s.asking), stay = () => useLeavingDemo.setState({ asking: false });
  if (!asking) return null;
  return (
    <Dialog title="Leave the demo?" onClose={stay} actions={<>
      <Button variant="ghost" onClick={stay}>Stay</Button>
      <Button variant="danger" onClick={leaveDemo}>Leave demo</Button>
    </>}>
      <p className="mt-2 text-[13px] leading-[1.55] text-ink-2">You go to the sign-in screen, and the demo ends. Anything you made in it is lost for good: changes, drafts, published versions and answers. None of it moves to your account.</p>
    </Dialog>
  );
}
