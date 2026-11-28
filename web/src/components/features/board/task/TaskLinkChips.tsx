import { Flag } from 'lucide-react';

import { BlockedMark } from '@/components/features/board/task/BlockedMark';
import { Pill } from '@/components/shared/Pill';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { blockedByNote, blocksNote, type Task } from '@/lib/task';

type TaskLinkChipsProps = {
  task: Pick<Task, 'blockedBy' | 'blocks'>;
};

export function TaskLinkChips({ task }: TaskLinkChipsProps) {
  const blocked = blockedByNote(task);
  const blocking = blocksNote(task);

  return (
    <>
      {blocked && (
        <WithTooltip tooltip={blocked} named="Blocked">
          <span role="img" aria-label="Blocked" className="flex shrink-0">
            <Pill lead={<BlockedMark />} className="tabular-nums">
              {task.blockedBy.length}
            </Pill>
          </span>
        </WithTooltip>
      )}

      {blocking && (
        <WithTooltip tooltip={blocking} named="Blocking">
          <span role="img" aria-label="Blocking" className="flex shrink-0">
            <Pill
              lead={<Flag className="size-3.5 shrink-0" aria-hidden />}
              className="tabular-nums"
            >
              {task.blocks.length}
            </Pill>
          </span>
        </WithTooltip>
      )}
    </>
  );
}
