import { Flag } from 'lucide-react';

import { WithTooltip } from '@/components/shared/WithTooltip';
import { blockedByNote, type Task } from '@/lib/task';

type BlockedFlagProps = {
  task: Pick<Task, 'blockedBy'>;
};

export function BlockedFlag({ task }: BlockedFlagProps) {
  const note = blockedByNote(task);

  if (!note) {
    return null;
  }

  return (
    <WithTooltip tooltip={note} named="Blocked">
      <span
        role="img"
        aria-label="Blocked"
        className="flex size-6 shrink-0 items-center justify-center text-muted-foreground"
      >
        <Flag className="size-3.5" aria-hidden />
      </span>
    </WithTooltip>
  );
}
