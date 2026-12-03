import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type {
  ProducingRun,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  correctedWorkOf,
  producingRunOf,
} from '@maintenance/domain/services/producing-run';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const MAX_AT_ONCE = 200;

const HELD_RETRY_MS = 10 * 60_000;

// Gives the corrections recorded before review feedback went to the run that wrote the code to that run, and moves their patterns with them. A pattern that leaves its search says so, and the search stops once no pattern waits for it.
export class AttributeCorrections implements PendingJobsPort {
  readonly name = 'Correction attribution';

  constructor(
    private readonly corrections: CorrectionRepository,
    private readonly patterns: PatternRepository,
    private readonly work: WorkPort,
    private readonly lines: LinesPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  #restsUntil: Date | null = null;

  async processDue(): Promise<void> {
    const now = this.clock.now();

    if (this.#restsUntil && now.getTime() < this.#restsUntil.getTime()) {
      return;
    }

    const due = await this.corrections.unattributed(MAX_AT_ONCE);

    if (due.length === 0) {
      return;
    }

    const attributed = await this.attributedOf(due);
    const held = await this.transaction.inTransaction(async () => {
      for (const each of attributed) {
        const before = due.find((correction) => correction.id.equals(each.id));

        if (before && each !== before) {
          await this.corrections.save(each);
        }
      }

      const kept = await this.patternsMoved(attributed, now);

      await this.corrections.attributed(
        due.filter((each) => !kept.has(each.id.value)).map((each) => each.id),
      );
      return kept;
    });

    // A pattern being filed or fixed keeps its members a while: their corrections are tried again later.
    this.#restsUntil =
      held.size > 0 ? new Date(now.getTime() + HELD_RETRY_MS) : null;
    this.logger.info(
      { attributed: due.length - held.size, held: held.size },
      'Attributed corrections recorded before they went to the run that wrote the code',
    );
  }

  private async attributedOf(
    due: readonly Correction[],
  ): Promise<Correction[]> {
    const runsOfTask = new Map<string, Promise<ProducingRun[]>>();
    const attributed: Correction[] = [];

    for (const correction of due) {
      const about = correctedWorkOf(correction);
      const key = correction.taskId.value;
      const runs =
        runsOfTask.get(key) ?? this.work.producingRuns(correction.taskId);
      runsOfTask.set(key, runs);
      const run = about && producingRunOf(await runs, about);

      attributed.push(run ? correction.attributedTo(run) : correction);
    }

    return attributed;
  }

  // The corrections whose patterns keep their members for now.
  private async patternsMoved(
    attributed: readonly Correction[],
    now: Date,
  ): Promise<Set<string>> {
    const stations = new Map(
      attributed.map((each) => [each.id.value, each.stationId]),
    );
    const lineIds = new Map<string, LineId>(
      attributed.map((each) => [each.lineId.value, each.lineId]),
    );
    const kept = new Set<string>();

    for (const lineId of lineIds.values()) {
      const line = await this.lines.line(lineId);
      const nameOf = (stationId: StationId): string =>
        line?.stations.find((each) => each.id.equals(stationId))?.name ??
        'another station';

      for (const pattern of await this.patterns.ofLineLocked(lineId)) {
        const elsewhere = pattern.members.filter(
          (each) =>
            !(
              stations.get(each.correctionId.value)?.equals(each.stationId) ??
              true
            ),
        );

        if (elsewhere.length === 0) {
          continue;
        }

        if (pattern.keepsMembers) {
          elsewhere.forEach((each) => kept.add(each.correctionId.value));
          continue;
        }

        await this.patterns.save(pattern.reattributed(stations, nameOf, now));
      }
    }

    return kept;
  }
}
