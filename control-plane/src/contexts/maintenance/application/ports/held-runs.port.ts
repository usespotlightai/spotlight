import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const HELD_RUNS = Symbol('MAINTENANCE_HELD_RUNS');

export interface HeldRun {
  readonly runId: RunId;
  readonly teamId: TeamId;
  readonly taskId: TaskId | null;
  // A replay: taskId is the task it replays.
  readonly trial: boolean;
  readonly setups: ReadonlyMap<string, string>;
}

export interface HeldRunsPort {
  heldBy(runId: RunId, runner: RunnerId): Promise<HeldRun | null>;
}
