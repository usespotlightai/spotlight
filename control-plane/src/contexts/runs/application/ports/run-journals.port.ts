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

  /**
   * When the run's working copy was ready on the attempt it started from, by the runner's own clock: the clock git's
   * commit times are on, which the control plane's need not be. Null when that attempt journalled no ready working copy.
   */
  workingCopyReadyAt(runId: RunId): Promise<Date | null>;
}
