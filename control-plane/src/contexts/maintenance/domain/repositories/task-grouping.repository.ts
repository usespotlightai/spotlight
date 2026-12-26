import type { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const TASK_GROUPINGS = Symbol('TASK_GROUPINGS');

export interface TaskGroupingRepository {
  ofTask(taskId: TaskId): Promise<TaskGrouping | null>;
  // Locked until the transaction ends, so that a round does not end while something is recorded for it. Without one yet, the task is locked instead, so that none is started meanwhile. Taken after the locks on patterns and corrections, and before that on the month's spend.
  ofTaskLocked(taskId: TaskId): Promise<TaskGrouping | null>;
  nextDue(now: Date): Promise<TaskGrouping | null>;
  add(grouping: TaskGrouping): Promise<void>;
  save(grouping: TaskGrouping): Promise<void>;
  ofLine(lineId: LineId): Promise<TaskGrouping[]>;
  ofTeam(teamId: TeamId): Promise<TaskGrouping[]>;
  // The team's pending groupings that wait until the time given or later.
  heldFrom(teamId: TeamId, at: Date): Promise<number>;
  ofWorkspace(workspaceId: WorkspaceId): Promise<TaskGrouping[]>;
  remove(grouping: TaskGrouping): Promise<void>;
}
