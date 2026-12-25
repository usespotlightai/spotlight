import { AddBlockerMenu } from '@/components/features/board/task/AddBlockerMenu';
import { LinkedTaskRow } from '@/components/features/board/task/LinkedTaskRow';
import { TASK_PROPERTIES_HEADING } from '@/components/features/board/task/TaskLayout';
import { useBlockTask } from '@/hooks/api/useBlockTask';
import type { StationResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import type { LinkedTask, Task } from '@/lib/task';

type BlockedBySectionProps = {
  slug?: string;
  teamId: string;
  task: Task;
  stations?: readonly StationResponseDto[];
};

export function BlockedBySection({
  slug,
  teamId,
  task,
  stations = [],
}: BlockedBySectionProps) {
  const { mutate } = useBlockTask();

  if (task.blockedBy.length === 0 && !task.blockable) {
    return null;
  }

  const save = (blockedBy: readonly LinkedTask[]) =>
    mutate({
      teamId,
      taskId: task.id,
      blockedBy,
      was: task.blockedBy.map((each) => each.id),
    });

  return (
    <section className="flex flex-col gap-1.5">
      <h2 className={TASK_PROPERTIES_HEADING}>
        {t('board.blockedBySection.blockedBy')}
      </h2>

      {task.blockedBy.map((blocker) => (
        <LinkedTaskRow
          key={blocker.id}
          slug={slug}
          linked={blocker}
          onRemove={
            task.blockable
              ? () =>
                  save(task.blockedBy.filter((each) => each.id !== blocker.id))
              : undefined
          }
        />
      ))}

      {task.blockable && (
        <AddBlockerMenu
          teamId={teamId}
          task={task}
          stations={stations}
          onAdd={(blocker) => save([...task.blockedBy, blocker])}
        />
      )}
    </section>
  );
}
