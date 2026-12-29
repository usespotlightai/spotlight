import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type {
  ProducingRun,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { CorrectionVersionConflictError } from '@maintenance/domain/exceptions/correction-version-conflict.error';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type {
  QueuedCorrection,
  CorrectionRepository,
} from '@maintenance/domain/repositories/correction.repository';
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
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const MAX_AT_ONCE = 200;

const HELD_RETRY_MS = 10 * 60_000;

interface Attributed {
  readonly free: number;
  // The corrections whose patterns keep their members for now, by id, with those patterns.
  readonly held: ReadonlyMap<string, readonly string[]>;
}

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

const byLine = (
  corrections: readonly QueuedCorrection[],
): ReadonlyMap<string, readonly QueuedCorrection[]> => {
  const lines = new Map<string, QueuedCorrection[]>();

  for (const each of corrections) {
    lines.set(each.lineId.value, [
      ...(lines.get(each.lineId.value) ?? []),
      each,
    ]);
  }
  return lines;
};

// Gives the corrections recorded before review feedback went to the run that wrote what it is about to that run, and moves their patterns with them. A pattern that leaves its search says so, and the search stops once no pattern waits for it.
//
// Each line is attributed on its own, so one that fails or holds its corrections keeps no other line's.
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
    apart: EntriesApartOf,
  ) {
    this.#lines = apart.job(this.name);
  }

  readonly #lines: EntriesApart;

  async processDue(stopping?: AbortSignal): Promise<void> {
    const now = this.clock.now();
    const holding = new Set<string>();
    const held = new Map<string, readonly string[]>();
    let attributed = 0;
    let after: QueuedCorrection | null = null;

    // Pages past corrections held by earlier pages, so a long hold never starves the rest of the queue.
    for (;;) {
      const due = await this.corrections.unattributed(
        MAX_AT_ONCE,
        after,
        this.#lines.resting(),
      );
      const last = itemAt(due, due.length - 1);

      if (!last) {
        break;
      }

      for (const [line, onLine] of byLine(due)) {
        if (stopping?.aborted) {
          break;
        }

        const done = await this.attributedOn(line, onLine, now);

        attributed += done?.free ?? 0;
        done?.held.forEach((patterns, id) => {
          held.set(id, patterns);
          holding.add(line);
        });
      }

      after = last;

      if (due.length < MAX_AT_ONCE || stopping?.aborted) {
        break;
      }
    }

    // A pattern being filed or fixed keeps its members a while: their corrections are tried again later.
    for (const line of holding) {
      this.#lines.rest(line, new Date(now.getTime() + HELD_RETRY_MS));
    }

    if (attributed > 0 || held.size > 0) {
      this.logger.info(
        { attributed, held: held.size, heldBy: heldByPattern(held) },
        'Attributed corrections recorded before they went to the run that wrote the code',
      );
    }
  }

  private async attributedOn(
    line: string,
    queued: readonly QueuedCorrection[],
    now: Date,
  ): Promise<Attributed | null> {
    const of = itemAt(queued, 0);

    if (!of) {
      return null;
    }

    const worked = await this.#lines.work(
      {
        key: line,
        about: { workspaceId: of.workspaceId.value, teamId: of.teamId.value },
        named: { lineId: line },
      },
      async () =>
        this.attributedUnlessChanged(
          of.lineId,
          await this.corrections.find(queued.map((each) => each.id)),
          now,
        ),
    );

    return worked.kind === 'done' ? worked.value : null;
  }

  // Null when another writer was first, as another pass at the same time: no fault of the line, so the next pass goes on with it.
  private async attributedUnlessChanged(
    lineId: LineId,
    due: readonly Correction[],
    now: Date,
  ): Promise<Attributed | null> {
    const found = await this.attributionsOf(due);

    try {
      return await this.transaction.inTransaction(async () => {
        const held = await this.patternsMoved(lineId, found, now);
        const free = due.filter((each) => !held.has(each.id.value));

        await this.corrections.attributed(free.map((each) => each.id));

        return { free: free.length, held };
      });
    } catch (error) {
      if (
        error instanceof CorrectionVersionConflictError ||
        error instanceof PatternVersionConflictError
      ) {
        this.logger.info(
          { lineId: lineId.value },
          'Another writer changed the corrections or patterns of a line first; the next pass attributes them',
        );
        return null;
      }

      throw error;
    }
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

  // Saves each correction of a line where it now counts, and moves pattern members to the run each pattern counts them against. Returns the corrections whose patterns keep their members for now, with those patterns.
  private async patternsMoved(
    lineId: LineId,
    onLine: readonly Attribution[],
    now: Date,
  ): Promise<Map<string, string[]>> {
    const kept = new Map<string, string[]>();
    const line = await this.lines.line(lineId);
    const nameOf = (stationId: StationId): string =>
      line?.stations.find((each) => each.id.equals(stationId))?.name ??
      'another station';
    const patterns = (await this.patterns.ofLineLocked(lineId)).filter(
      (each) => each.source === 'corrections',
    );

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

    return kept;
  }
}
