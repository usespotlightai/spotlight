import type {
  CorrectedTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { sortedAtItsEnd } from '@maintenance/domain/services/sorting-rounds';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const groupedTaskOf = (
  task: CorrectedTask,
): Parameters<typeof TaskGrouping.finished>[0] => ({
  taskId: task.id,
  workspaceId: task.workspaceId,
  teamId: task.teamId,
  lineId: task.lineId,
});

/** Has the corrections of a task without a grouping sorted if it finished after one of these. Called while the grouping is locked, so that whoever records a correction or hears of the end waits. */
export const startedAtItsEnd = async (
  {
    work,
    groupings,
  }: {
    readonly work: Pick<WorkPort, 'task'>;
    readonly groupings: Pick<TaskGroupingRepository, 'add'>;
  },
  taskId: TaskId,
  open: readonly Correction[],
): Promise<void> => {
  const task = await work.task(taskId);

  if (task && sortedAtItsEnd(task, open)) {
    await groupings.add(TaskGrouping.finished(groupedTaskOf(task)));
  }
};
