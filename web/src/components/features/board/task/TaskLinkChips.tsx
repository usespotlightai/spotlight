import { BlockedMark } from '@/components/features/board/task/BlockedMark';
import { BlockingMark } from '@/components/features/board/task/BlockingMark';
import { Tag } from '@/components/shared/Tag';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { t } from '@/lib/i18n';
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
        <WithTooltip tooltip={blocked} named={t('board.taskLinkChips.blocked')}>
          <span
            role="img"
            aria-label={t('board.taskLinkChips.blocked')}
            className="flex shrink-0"
          >
            <Tag lead={<BlockedMark />}>{task.blockedBy.length}</Tag>
          </span>
        </WithTooltip>
      )}

      {blocking && (
        <WithTooltip
          tooltip={blocking}
          named={t('board.taskLinkChips.blocking')}
        >
          <span
            role="img"
            aria-label={t('board.taskLinkChips.blocking')}
            className="flex shrink-0"
          >
            <Tag lead={<BlockingMark />}>{task.blocks.length}</Tag>
          </span>
        </WithTooltip>
      )}
    </>
  );
}
