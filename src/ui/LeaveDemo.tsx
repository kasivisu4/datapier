// Asked before the demo ends, when something was done in it. One dialog for every way out (app/demoWork.ts).
import { leaveDemo } from '../app/demo';
import { useLeavingDemo } from '../app/demoWork';
import { Dialog } from './Dialog';
import { Button } from './primitives';

export function LeaveDemoDialog() {
  const asking = useLeavingDemo((s) => s.asking), stay = () => useLeavingDemo.setState({ asking: false });
  if (!asking) return null;
  return (
    <Dialog title="Leave the demo?" onClose={stay} actions={<>
      <Button variant="ghost" onClick={stay}>Stay in the demo</Button>
      <Button variant="danger" onClick={leaveDemo}>Discard it and sign in</Button>
    </>}>
      <p className="mt-2 text-[13px] leading-[1.55] text-ink-2">Everything you made here is lost for good: your changes, drafts, published versions and answers. None of it moves to your account.</p>
    </Dialog>
  );
}
