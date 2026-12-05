import type { CorrectedRunsPort } from '@replays/application/ports/corrected-runs.port';
import type { InsightsPort } from '@replays/application/ports/insights.port';
import { uncorrectedOriginalsOf } from '@replays/domain/services/replay-calibration';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class UncorrectedRuns {
  constructor(
    private readonly insights: InsightsPort,
    private readonly corrections: CorrectedRunsPort,
  ) {}

  // Of these replayed runs, those people accepted as they left the work.
  async among(runs: readonly RunId[]): Promise<ReadonlySet<string>> {
    if (runs.length === 0) {
      return new Set();
    }

    return uncorrectedOriginalsOf(
      runs,
      await this.insights.acceptedChangesOf(runs),
      await this.corrections.correctedAmong(runs),
    );
  }
}
