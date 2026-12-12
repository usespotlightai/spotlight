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

  // Of these replayed runs, the station's first runs of tasks people accepted, on the side their own work earned.
  async among(runs: readonly RunId[]): Promise<CalibrationOriginals> {
    if (runs.length === 0) {
      return {
        firstRuns: new Set(),
        uncorrected: new Set(),
        sentBack: new Set(),
      };
    }

    // Runs sent back only for a conflict with their base fail at their station, but neither a replay nor a judge meets the conflict, so they stay off both sides (R11-P3-47).
    const { awaiting, conflictOnly } =
      await this.corrections.correctedAmong(runs);

    // Both sides are Insights' station-success answer: a task its station kept the work of, and the runs whose work came back or a correction faults.
    return calibrationOriginalsOf(
      runs,
      new Set((await this.insights.acceptedChangesOf(runs)).keys()),
      await this.insights.cameBackOf(runs),
      firstRunsOf(await this.insights.runNumbersOf(runs)),
      awaiting,
      conflictOnly,
    );
  }
}
