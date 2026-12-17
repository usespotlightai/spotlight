import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import {
  conflictOnlyRunsOf,
  movedOnForConflictAfterDoneOf,
} from '@maintenance/domain/services/conflict-only';
import { correctingRepliesOf } from '@maintenance/domain/services/correcting-replies';
import { sentBackByPersonOf } from '@maintenance/domain/services/person-send-backs';
import { sendBackNotesOn } from '@maintenance/domain/services/send-back-notes';
import type {
  CorrectedRunsDto,
  CorrectedRunsPort,
} from '@replays/application/ports/corrected-runs.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class CorrectedRuns implements CorrectedRunsPort {
  constructor(
    private readonly corrections: CorrectionRepository,
    private readonly work: Pick<
      WorkPort,
      'lineReturnsOf' | 'lineMovesAfterDoneOf' | 'personNotesAfter'
    >,
  ) {}

  async correctedAmong(runs: readonly RunId[]): Promise<CorrectedRunsDto> {
    if (runs.length === 0) {
      return {
        faulted: new Set(),
        awaiting: new Set(),
        conflictOnly: new Set(),
        conflictAfterDone: new Set(),
        sentBackByPerson: new Set(),
      };
    }

    const notesAfter = await this.work.personNotesAfter(runs);
    // Each run's own corrections, and the note of a person's send-back of its work, which is recorded on the run the work went back to.
    const corrections = [
      ...(await this.corrections.ofRuns(runs)),
      ...sendBackNotesOn(
        notesAfter,
        notesAfter.size === 0
          ? []
          : await this.corrections.ofTasks(
              [...notesAfter.values()].map((each) => each.taskId),
            ),
      ),
    ];
    const faulted = new Set(
      corrections
        .filter((each) => each.faultsItsRun)
        .map((each) => each.runId.value),
    );
    const movesAfterDone = await this.work.lineMovesAfterDoneOf(runs);

    return {
      faulted,
      awaiting: new Set(
        corrections
          .filter((each) => each.awaitsClassification)
          .map((each) => each.runId.value)
          .filter((each) => !faulted.has(each)),
      ),
      conflictOnly: conflictOnlyRunsOf(
        corrections,
        await this.work.lineReturnsOf(runs),
        movesAfterDone,
      ),
      conflictAfterDone: movedOnForConflictAfterDoneOf(
        corrections,
        movesAfterDone,
      ),
      sentBackByPerson: sentBackByPersonOf(corrections),
    };
  }

  async correctingRepliesAmong(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, readonly number[]>> {
    return correctingRepliesOf(await this.corrections.ofRuns(runs));
  }
}
