import type { RunAttempt } from '@maintenance/domain/aggregates/run-digest.aggregate';
import type {
  RecordedTaskAttempt,
  TrailAttempt,
} from '@maintenance/domain/value-objects/run-trail';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const RUN_TRAILS = Symbol('MAINTENANCE_RUN_TRAILS');

export interface RecordedAttemptsPage {
  readonly read: number;
  readonly attempts: readonly RunAttempt[];
  readonly next: string | null;
}

export interface RunTrailsPort {
  recordedAttemptOf(
    runId: RunId,
    attempt: number,
  ): Promise<RecordedTaskAttempt | null>;

  trailOf(runId: RunId, attempt: number): Promise<TrailAttempt | null>;

  recordedAttemptsOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, readonly number[]>>;

  recordedTaskAttemptsSince(
    since: Date,
    after: string | null,
    max: number,
  ): Promise<RecordedAttemptsPage>;
}
