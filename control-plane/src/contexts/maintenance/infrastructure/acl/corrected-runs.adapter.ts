import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import { conflictOnlyRunsOf } from '@maintenance/domain/services/conflict-only';
import { correctingRepliesOf } from '@maintenance/domain/services/correcting-replies';
import type {
  CorrectedRunsDto,
  CorrectedRunsPort,
} from '@replays/application/ports/corrected-runs.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class CorrectedRuns implements CorrectedRunsPort {
  constructor(
    private readonly corrections: CorrectionRepository,
    private readonly work: Pick<WorkPort, 'lineReturnsOf'>,
  ) {}

  async correctedAmong(runs: readonly RunId[]): Promise<CorrectedRunsDto> {
    if (runs.length === 0) {
      return {
        faulted: new Set(),
        awaiting: new Set(),
        conflictOnly: new Set(),
      };
    }

    const corrections = await this.corrections.ofRuns(runs);
    const faulted = new Set(
      corrections
        .filter((each) => each.faultsItsRun)
        .map((each) => each.runId.value),
    );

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
      ),
    };
  }

  async correctingRepliesAmong(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, readonly number[]>> {
    return correctingRepliesOf(await this.corrections.ofRuns(runs));
  }
}
