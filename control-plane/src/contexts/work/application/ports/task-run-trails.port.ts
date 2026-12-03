import type {
  RecordedAttempt,
  RunTrailRead,
} from '@runs/application/contracts/run-journal.contract';
import type { RunUsageFacts } from '@runs/application/ports/run-usage-reader.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const TASK_RUN_TRAILS = Symbol('TASK_RUN_TRAILS');

export interface RecordedTaskAttempt {
  readonly runId: RunId;
  readonly attempt: number;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly taskId: TaskId;
  readonly recordedAt: Date;
}

export interface TaskAttemptsPage {
  readonly read: number;
  readonly attempts: readonly RecordedTaskAttempt[];
  readonly next: string | null;
}

export interface TaskRunTrailsPort {
  recordedAttemptOf(
    runId: RunId,
    attempt: number,
  ): Promise<RecordedTaskAttempt | null>;

  trailOf(runId: RunId, attempt: number): Promise<RunTrailRead>;

  recordedAttemptsOf(runIds: readonly RunId[]): Promise<RecordedAttempt[]>;

  // What any run, a replay's too, used and cost.
  usagesOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, RunUsageFacts>>;

  recordedTaskAttemptsSince(
    since: Date,
    after: string | null,
    max: number,
  ): Promise<TaskAttemptsPage>;
}
