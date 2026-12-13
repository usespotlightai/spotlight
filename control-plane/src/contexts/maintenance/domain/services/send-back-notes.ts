import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// A correction as it bears on one run's own work.
export type CorrectionOfRun = Pick<
  Correction,
  'faultsItsRun' | 'classification' | 'awaitsClassification'
> & { readonly runId: RunId };

// A person's send-back with a note is recorded as a correction of the run the work goes back to (R11-P3-6). It is also the person's verdict on the run whose work they received and sent back, as a review that passed what they found wrong: the note bears on that run's own work as well. A send-back with no note records no correction, so it faults neither run (R11-P3-49 follow-up).
export const sendBackNotesOn = (
  notesAfter: ReadonlyMap<
    string,
    { readonly taskId: TaskId; readonly position: number }
  >,
  corrections: readonly Pick<
    Correction,
    | 'taskId'
    | 'notePosition'
    | 'source'
    | 'faultsItsRun'
    | 'classification'
    | 'awaitsClassification'
  >[],
): readonly CorrectionOfRun[] =>
  [...notesAfter].flatMap(([run, note]) =>
    corrections
      .filter(
        (each) =>
          each.source === 'sent-back' &&
          each.taskId.equals(note.taskId) &&
          each.notePosition === note.position,
      )
      .map((each) => ({
        runId: RunId.of(run),
        faultsItsRun: each.faultsItsRun,
        classification: each.classification,
        awaitsClassification: each.awaitsClassification,
      })),
  );
