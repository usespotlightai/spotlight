import type {
  RecordedAttempt,
  RecordedAttemptsPage,
  RunChanges,
  RunJournal,
  RunStepCounts,
  RunTrailRead,
} from '@runs/application/contracts/run-journal.contract';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const RUN_JOURNALS = Symbol('RUN_JOURNALS');

export interface RunJournalsPort {
  ofRuns(runIds: readonly RunId[]): Promise<RunJournal[]>;

  countsOf(runIds: readonly RunId[]): Promise<Map<string, RunStepCounts>>;

  changesOf(runIds: readonly RunId[]): Promise<RunChanges[]>;

  trailOf(runId: RunId, attempt: number): Promise<RunTrailRead>;

  recordedAttemptsOf(runIds: readonly RunId[]): Promise<RecordedAttempt[]>;

  recordedAttemptsSince(
    since: Date,
    after: string | null,
    max: number,
  ): Promise<RecordedAttemptsPage>;

  lastWordsReceivedAt(runId: RunId): Promise<Date | null>;
}
