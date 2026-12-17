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
import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import {
  changedSinceStartIn,
  fileChangesOf,
  hunksOfRun,
  sameChangeIn,
} from '@runs/application/read-models/file-changes';
import { lastWordsIn } from '@runs/application/read-models/last-words';
import { tracedRunsOf, traceOf } from '@runs/application/read-models/run-trace';
import { stepsThrough } from '@runs/domain/services/journal-step-numbers';
import { workingCopyPathsIn } from '@runs/domain/services/working-copy-path';

export class RunJournalReadings implements RunJournalReadingsPort {
  traceOf(
    runs: readonly RunToTrace[],
    journals: readonly RunJournal[],
    connections: readonly ConnectionOfRun[],
  ): Trace {
    return traceOf(tracedRunsOf(runs, journals, connections));
  }

  fileChangesOf(journal: RunJournal): readonly FileChange[] {
    return fileChangesOf(journal);
  }

  lastWordsIn(
    attempts: readonly RunJournal[],
    since: Date | null,
  ): string | null {
    return lastWordsIn(attempts, since);
  }

  workingCopyPathsIn(changes: RunChanges): readonly string[] {
    return workingCopyPathsIn(changes);
  }

  stepsThrough(
    attempts: readonly RunJournal[],
    through: number | null,
  ): readonly NumberedJournalStep[] | null {
    return stepsThrough(attempts, through);
  }

  changedSinceStartIn(attempts: readonly RunJournal[]): boolean | null {
    return changedSinceStartIn(attempts);
  }

  sameChangeIn(
    one: readonly RunJournal[],
    other: readonly RunJournal[],
  ): boolean | null {
    return sameChangeIn(one, other);
  }

  hunksIn(
    attempts: readonly RunJournal[],
    checkouts: readonly string[],
  ): readonly ChangeHunk[] {
    return hunksOfRun(attempts, checkouts);
  }
}
