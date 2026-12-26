import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { InvalidTaskBlockerError } from '@work/domain/exceptions/invalid-task-blocker.error';
import { TaskBlockingCycleError } from '@work/domain/exceptions/task-blocking-cycle.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { BlockingGraph } from '@work/domain/services/blocking-graph';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

export interface Blocker {
  readonly task: Task;
  readonly line: LineMap;
}

const openAmong = (
  workspaceId: WorkspaceId,
  blockers: readonly Blocker[],
): readonly Task[] =>
  blockers
    .filter(({ task: blocker, line }, at) => {
      if (!blocker.workspaceId.equals(workspaceId)) {
        throw new UnknownTaskError(blocker.id.value);
      }

      return (
        !blocker.completedOn(line) &&
        blockers.findIndex((other) => other.task.id.equals(blocker.id)) === at
      );
    })
    .map((each) => each.task);

export const Blocking = {
  forProposal(
    workspaceId: WorkspaceId,
    teamId: TeamId,
    blockers: readonly Blocker[],
  ): readonly TaskId[] {
    for (const { task: blocker, line } of blockers) {
      if (!blocker.workspaceId.equals(workspaceId)) {
        throw new UnknownTaskError(blocker.id.value);
      }

      if (!line.teamId.equals(teamId)) {
        throw new InvalidTaskBlockerError(
          `Task ${blocker.id.value} belongs to another team. Proposals can only depend on open tasks on the same team.`,
        );
      }

      if (blocker.completedOn(line)) {
        throw new InvalidTaskBlockerError(
          `Task ${blocker.id.value} is complete. Proposals can only depend on open tasks.`,
        );
      }
    }

    return openAmong(workspaceId, blockers).map((each) => each.id);
  },

  forNewTask(
    workspaceId: WorkspaceId,
    blockers: readonly Blocker[],
  ): readonly TaskId[] {
    return openAmong(workspaceId, blockers).map((each) => each.id);
  },

  forTask(
    task: Pick<Task, 'id' | 'workspaceId'>,
    blockers: readonly Blocker[],
    graph: BlockingGraph,
  ): readonly TaskId[] {
    const open = openAmong(task.workspaceId, blockers);

    if (open.some((each) => each.id.equals(task.id))) {
      throw new InvalidTaskBlockerError('A task cannot wait for itself.');
    }

    const cycle = open.find((each) => graph.waitsFor(each.id, task.id));

    if (cycle) {
      throw new TaskBlockingCycleError(cycle.title.value);
    }

    return open.map((each) => each.id);
  },
};
