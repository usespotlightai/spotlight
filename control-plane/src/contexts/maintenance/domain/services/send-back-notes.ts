import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// A correction as it bears on one run's own work.
export type CorrectionOfRun = Pick<
  Correction,
  'source' | 'faultsItsRun' | 'classification' | 'awaitsClassification'
> & { readonly runId: RunId };

// Where a note sits: its task and its position there.
export interface SendBackNote {
  readonly taskId: TaskId;
  readonly position: number;
}

// The note of a person's send-back that a correction records, which also bears on the run whose work they sent back; null for any other correction.
export const sendBackNoteOf = (
  correction: Pick<Correction, 'source' | 'taskId' | 'notePosition'>,
): SendBackNote | null =>
  correction.source === 'sent-back' && correction.notePosition !== null
    ? { taskId: correction.taskId, position: correction.notePosition }
    : null;

// A person's send-back with a note is recorded as a correction of the run the work goes back to (R11-P3-6). It is also the person's verdict on the run whose work they received and sent back, as a review that passed what they found wrong: the note bears on that run's own work as well. A send-back with no note records no correction, so it faults neither run (R11-P3-49 follow-up).
export const sendBackNotesOn = (
  notesAfter: ReadonlyMap<string, SendBackNote>,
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
      .filter((each) => {
        const sentBackWith = sendBackNoteOf(each);

        return (
          sentBackWith !== null &&
          sentBackWith.taskId.equals(note.taskId) &&
          sentBackWith.position === note.position
        );
      })
      .map((each) => ({
        runId: RunId.of(run),
        source: each.source,
        faultsItsRun: each.faultsItsRun,
        classification: each.classification,
        awaitsClassification: each.awaitsClassification,
      })),
  );
