import type { CorrectedRunsPort } from '@replays/application/ports/corrected-runs.port';
import type { InsightsPort } from '@replays/application/ports/insights.port';
import { firstRunsOf } from '@replays/domain/services/first-runs';
import {
  type CalibrationOriginals,
  calibrationOriginalsOf,
} from '@replays/domain/services/replay-calibration';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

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

    const laterRuns = await this.insights.laterRunsOf(runs);
    const acceptedChanges = await this.insights.acceptedChangesOf(runs);
    // A run is on the sent-back side only when its station failed it and a correction faults its own change, or a person sent its station's work on the task back later; one sent back only for a conflict with its base, by a correction or by the line, or one nothing faults, as a person's send-back with no note, is on neither side (R11-P3-47, R11-P3-49, R11-P1-76).
    const {
      faulted,
      awaiting,
      conflictOnly,
      conflictAfterDone,
      sentBackByPerson,
    } = await this.corrections.correctedAmong(
      [
        ...new Set([
          ...runs.map((each) => each.value),
          ...[...laterRuns.values()].flat(),
        ]),
      ].map((each) => RunId.of(each)),
    );

    // Station failure is Insights' station-success answer: a task its station kept the work of, and the runs whose work came back or a correction faults.
    return calibrationOriginalsOf(
      runs,
      new Set(acceptedChanges.keys()),
      firstRunsOf(await this.insights.runNumbersOf(runs)),
      {
        cameBack: await this.insights.cameBackOf(runs),
        faulted,
        awaiting,
        conflictOnly,
        conflictAfterDone,
        laterRuns,
        sentBackByPerson,
        keptWork: new Map(
          [...acceptedChanges].map(([run, kept]) => [run, kept.value]),
        ),
      },
    );
  }
}
