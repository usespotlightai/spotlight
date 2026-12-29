import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const SENT_BACK_RUNS = Symbol('SENT_BACK_RUNS');

export interface SentBackBy {
  readonly taskId: TaskId;
  readonly stationId: StationId;
  readonly by: UserId;
  readonly at: Date;
}

export interface SentBackRun {
  readonly runId: RunId;
  // The run left a note, so it may have finished the task, and the person may have messaged another run of it by name.
  readonly maySendBackAnother: boolean;
}

export interface SentBackRunsPort {
  // The run a person's message sent back; null when they did not send the task back with a message, or no run had ended there.
  byMessage(sentBack: SentBackBy): Promise<SentBackRun | null>;
}
