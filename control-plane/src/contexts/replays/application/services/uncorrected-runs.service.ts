import type { CorrectedRunsPort } from '@replays/application/ports/corrected-runs.port';
import type { InsightsPort } from '@replays/application/ports/insights.port';
import { firstRunsOf } from '@replays/domain/services/first-runs';
import {
  type CalibrationOriginals,
  calibrationOriginalsOf,
} from '@replays/domain/services/replay-calibration';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class UncorrectedRuns {
  constructor(
    private readonly insights: InsightsPort,
    private readonly corrections: CorrectedRunsPort,
  ) {}

  // Of these replayed runs, the station's first runs, those people accepted as they left the work, and those they sent back or corrected.
  async among(runs: readonly RunId[]): Promise<CalibrationOriginals> {
    if (runs.length === 0) {
      return {
        firstRuns: new Set(),
        uncorrected: new Set(),
        sentBack: new Set(),
      };
    }

    return calibrationOriginalsOf(
      runs,
      await this.insights.acceptedChangesOf(runs),
      await this.corrections.correctedAmong(runs),
      firstRunsOf(await this.insights.runNumbersOf(runs)),
    );
  }

  // Of these runs, those a person's reply corrected.
  correctedByReply(runs: readonly RunId[]): Promise<ReadonlySet<string>> {
    return runs.length === 0
      ? Promise.resolve(new Set())
      : this.corrections.correctedByReplyAmong(runs);
  }
}
