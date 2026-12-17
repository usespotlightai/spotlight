import type {
  ChangeHunk,
  FileChange,
  NumberedJournalStep,
  RunChanges,
  RunJournal,
} from '@runs/application/contracts/run-journal.contract';
import type {
  RunToTrace,
  Trace,
} from '@runs/application/contracts/run-trace.contract';
import type { ConnectionOfRun } from '@runs/application/ports/run-connections.port';

export const RUN_JOURNAL_READINGS = Symbol('RUN_JOURNAL_READINGS');

export interface RunJournalReadingsPort {
  traceOf(
    runs: readonly RunToTrace[],
    journals: readonly RunJournal[],
    connections: readonly ConnectionOfRun[],
  ): Trace;

  fileChangesOf(journal: RunJournal): readonly FileChange[];

  lastWordsIn(
    attempts: readonly RunJournal[],
    since: Date | null,
  ): string | null;

  workingCopyPathsIn(changes: RunChanges): readonly string[];

  stepsThrough(
    attempts: readonly RunJournal[],
    through: number | null,
  ): readonly NumberedJournalStep[] | null;

  /** Whether the run left a checkout other than the commit it began on, by its last journalled diff; null where untold. */
  changedSinceStartIn(attempts: readonly RunJournal[]): boolean | null;

  /** Whether two runs left the same change in their checkouts, by their last journalled diffs; null where either is untold. */
  sameChangeIn(
    one: readonly RunJournal[],
    other: readonly RunJournal[],
  ): boolean | null;

  /** Prefers the working copy's diff the runner journalled over the changes of edit tools. */
  hunksIn(
    attempts: readonly RunJournal[],
    checkouts: readonly string[],
  ): readonly ChangeHunk[];
}
