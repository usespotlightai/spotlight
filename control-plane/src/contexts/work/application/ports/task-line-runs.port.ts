import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { EndedLineRun } from '@work/domain/services/run-sent-back';

export const TASK_LINE_RUNS = Symbol('TASK_LINE_RUNS');

export interface TaskLineRunsPort {
  // The runs the line ordered for the task at the station that have ended, as Runs says where Work has not heard of the end yet.
  endedAt(
    taskId: TaskId,
    stationId: StationId,
  ): Promise<readonly EndedLineRun[]>;
}
