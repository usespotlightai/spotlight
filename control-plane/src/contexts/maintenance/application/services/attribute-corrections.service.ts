import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type {
  ProducingRun,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  correctedWorkOf,
  countedRunOf,
  producingRunOf,
  pullRequestWriterOfCorrection,
  runOfConcern,
} from '@maintenance/domain/services/producing-run';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const MAX_AT_ONCE = 200;

const HELD_RETRY_MS = 10 * 60_000;

// What holds the corrections of a line whose stored patterns cannot be read, for the log.
const UNREADABLE = 'a pattern stored inconsistently';

interface Attribution {
  readonly correction: Correction;
  readonly change: Correction;
  readonly writer: ProducingRun | null;
}

// Where a correction counts: against the run that wrote the pull request's text when every pattern it is in counts it there, else against the run that wrote the change.
const countedOf = (
  found: Attribution,
  patterns: readonly Pattern[],
): Correction => {
  const { correction, change, writer } = found;
  const concerns = patterns
    .filter((each) => each.has(correction.id))
    .map((each) => each.concerns);
  const counted = countedRunOf(concerns, correction, {
    change: null,
    pullRequest: writer,
  });

  return counted ? correction.attributedTo(counted) : change;
};

// How many held corrections each pattern holds, for the log.
const heldByPattern = (
  held: ReadonlyMap<string, readonly string[]>,
): Record<string, number> => {
  const counts: Record<string, number> = {};

  for (const patterns of held.values()) {
    for (const each of patterns) {
      counts[each] = (counts[each] ?? 0) + 1;
    }
  }
  return counts;
};

// Gives the corrections recorded before review feedback went to the run that wrote what it is about to that run, and moves their patterns with them. A pattern that leaves its search says so, and the search stops once no pattern waits for it.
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

    let attributed = 0;
    const held = new Map<string, readonly string[]>();
    let after: Correction | null = null;

    // Pages past corrections held by earlier pages, so a long hold never starves the rest of the queue.
    for (;;) {
      const due = await this.corrections.unattributed(MAX_AT_ONCE, after);
      const last = itemAt(due, due.length - 1);

      if (!last) {
        break;
      }

      const found = await this.attributionsOf(due);
      const done = await this.transaction.inTransaction(async () => {
        const holding = await this.patternsMoved(found, now);
        const free = due.filter((each) => !holding.has(each.id.value));

        await this.corrections.attributed(free.map((each) => each.id));
        due
          .filter((each) => holding.has(each.id.value))
          .forEach((each) =>
            held.set(each.id.value, holding.get(each.id.value) ?? []),
          );
        return free.length;
      });

      attributed += done;
      after = last;

      if (due.length < MAX_AT_ONCE) {
        break;
      }
    }

    if (attributed === 0 && held.size === 0) {
      return;
    }

    // A pattern being filed or fixed keeps its members a while: their corrections are tried again later.
    this.#restsUntil =
      held.size > 0 ? new Date(now.getTime() + HELD_RETRY_MS) : null;
    this.logger.info(
      { attributed, held: held.size, heldBy: heldByPattern(held) },
      'Attributed corrections recorded before they went to the run that wrote the code',
    );
  }

  // Each correction with the run that wrote the change it is about, and the run that wrote the pull request's text before it.
  private async attributionsOf(
    due: readonly Correction[],
  ): Promise<Attribution[]> {
    const runsOfTask = new Map<string, Promise<ProducingRun[]>>();
    const found: Attribution[] = [];

    for (const correction of due) {
      const about = correctedWorkOf(correction);
      const key = correction.taskId.value;
      const runs =
        runsOfTask.get(key) ?? this.work.producingRuns(correction.taskId);
      runsOfTask.set(key, runs);
      const run = about && producingRunOf(await runs, about);

      found.push({
        correction,
        change: run ? correction.attributedTo(run) : correction,
        writer: pullRequestWriterOfCorrection(await runs, correction),
      });
    }

    return found;
  }

  // Saves each correction where it now counts, and moves pattern members to the run each pattern counts them against. Returns the corrections whose patterns keep their members for now, with those patterns.
  private async patternsMoved(
    found: readonly Attribution[],
    now: Date,
  ): Promise<Map<string, string[]>> {
    const lineIds = new Map<string, LineId>(
      found.map((each) => [
        each.correction.lineId.value,
        each.correction.lineId,
      ]),
    );
    const kept = new Map<string, string[]>();

    for (const lineId of lineIds.values()) {
      const line = await this.lines.line(lineId);
      const nameOf = (stationId: StationId): string =>
        line?.stations.find((each) => each.id.equals(stationId))?.name ??
        'another station';
      const onLine = found.filter((each) =>
        each.correction.lineId.equals(lineId),
      );
      const stored = await this.storedOn(lineId);

      // One line whose patterns cannot be read must not hold up the other lines: its corrections are tried again later.
      if (stored === null) {
        onLine.forEach((each) =>
          kept.set(each.correction.id.value, [UNREADABLE]),
        );
        continue;
      }

      const patterns = stored.filter((each) => each.source === 'corrections');

      for (const each of onLine) {
        const counted = countedOf(each, patterns);

        if (counted !== each.correction) {
          await this.corrections.save(counted);
        }
      }

      for (const pattern of patterns) {
        const stations = new Map(
          onLine.map((each) => [
            each.correction.id.value,
            runOfConcern(pattern.concerns, each.correction, {
              change: each.change.stationId,
              pullRequest: each.writer?.stationId ?? null,
            }),
          ]),
        );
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
          const holder = `${pattern.key} (${pattern.state})`;

          elsewhere.forEach((each) =>
            kept.set(each.correctionId.value, [
              ...(kept.get(each.correctionId.value) ?? []),
              holder,
            ]),
          );
          continue;
        }

        await this.patterns.save(pattern.reattributed(stations, nameOf, now));
      }
    }

    return kept;
  }

  private async storedOn(lineId: LineId): Promise<Pattern[] | null> {
    try {
      return await this.patterns.ofLineLocked(lineId);
    } catch (error) {
      if (!(error instanceof InconsistentStateError)) {
        throw error;
      }

      this.logger.error(
        { err: error, lineId: lineId.value },
        'A stored pattern of a line is inconsistent; attributing its corrections again later',
      );
      return null;
    }
  }
}
