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

    // A run is on the sent-back side only when its station failed it and a correction or a person faults its own change; one sent back only for a conflict with its base, by a correction or by the line, or one nothing faults, is on neither side (R11-P3-47, R11-P3-49).
    const { faulted, awaiting, conflictOnly } =
      await this.corrections.correctedAmong(runs);

    // Station failure is Insights' station-success answer: a task its station kept the work of, and the runs whose work came back or a correction faults.
    return calibrationOriginalsOf(
      runs,
      new Set((await this.insights.acceptedChangesOf(runs)).keys()),
      firstRunsOf(await this.insights.runNumbersOf(runs)),
      {
        cameBack: await this.insights.cameBackOf(runs),
        faulted,
        sentBackByAPerson: new Set(
          [...(await this.insights.originalOutcomes(runs))]
            .filter(([, outcome]) => outcome === 'sent-back')
            .map(([run]) => run),
        ),
        awaiting,
        conflictOnly,
      },
    );
  }
}
