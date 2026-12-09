import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import { correctingRepliesOf } from '@maintenance/domain/services/correcting-replies';
import type { CorrectedRunsPort } from '@replays/application/ports/corrected-runs.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class CorrectedRuns implements CorrectedRunsPort {
  constructor(private readonly corrections: CorrectionRepository) {}

  async correctedAmong(runs: readonly RunId[]): Promise<ReadonlySet<string>> {
    return new Set(
      (await this.corrections.runsCorrectedAmong(runs)).map(
        (each) => each.value,
      ),
    );
  }

  async correctingRepliesAmong(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, readonly number[]>> {
    return correctingRepliesOf(await this.corrections.ofRuns(runs));
  }
}
