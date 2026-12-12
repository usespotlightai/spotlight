import type { CorrectedRunsPort } from '@replays/application/ports/corrected-runs.port';
import type { InsightsPort } from '@replays/application/ports/insights.port';
import { firstRunsOf } from '@replays/domain/services/first-runs';
import {
  type CalibrationOriginals,
  calibrationOriginalsOf,
  sentBackOf,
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

    const outcomes = await this.insights.originalOutcomes(runs);
    const sentBackByPeople = runs
      .filter((each) => outcomes.get(each.value) === 'sent-back')
      .map((each) => each.value);

    const { faulted, awaiting, retracted } =
      await this.corrections.correctedAmong(runs);

    return calibrationOriginalsOf(
      runs,
      new Set((await this.insights.acceptedChangesOf(runs)).keys()),
      sentBackOf(sentBackByPeople, faulted, retracted),
      firstRunsOf(await this.insights.runNumbersOf(runs)),
      awaiting,
    );
  }
}
