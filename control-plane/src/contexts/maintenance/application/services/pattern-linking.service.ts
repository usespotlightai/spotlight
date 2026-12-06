import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import { UnknownPatternError } from '@maintenance/domain/exceptions/unknown-pattern.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  followersOf,
  leadOf,
  patternLinksOf,
} from '@maintenance/domain/services/pattern-links';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

const MERGED_EVERY_MS = 24 * 60 * 60 * 1000;

// Folds the patterns of corrections on a line that the same correction words were sorted into.
export interface TwinFolding {
  twinsFolded(lineId: LineId): Promise<void>;
}

// Links the patterns of a line whose evidence overlaps, so that they are filed once, and merges duplicate patterns of corrections each night.
export class PatternLinking implements PendingJobsPort {
  readonly name = 'Pattern linking';

  #mergedAt: Date | null = null;

  constructor(
    private readonly patterns: PatternRepository,
    private readonly lines: LinesPort,
    private readonly twins: TwinFolding,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  // The nightly pass over every line: duplicate patterns of corrections are merged, then the patterns whose evidence overlaps are linked.
  async processDue(): Promise<void> {
    const now = this.clock.now();

    if (
      this.#mergedAt &&
      now.getTime() - this.#mergedAt.getTime() < MERGED_EVERY_MS
    ) {
      return;
    }

    for (const line of await this.lines.all()) {
      try {
        await this.twins.twinsFolded(line.id);
        await this.linked(line.id);
      } catch (error) {
        this.logger.warn(
          { err: error, lineId: line.id.value },
          'Not merging or linking the patterns of a line',
        );
      }
    }

    // Each instance keeps its own night: the pass is idempotent, and filing links first anyway.
    this.#mergedAt = now;
  }

  // Works the links of the line's waiting patterns out again from their evidence. One linked under a pattern already filed to a task joins that task.
  linked(lineId: LineId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const onLine = await this.patterns.ofLineLocked(lineId);
      const now = this.clock.now();

      for (const { pattern, link } of patternLinksOf(onLine, now)) {
        const next = link
          ? this.joined(
              pattern.linkedTo(link.to, link.reason, now),
              link.to,
              now,
            )
          : pattern.unlinked();

        if (next !== pattern) {
          await this.patterns.save(next);
          this.logger.info(
            {
              lineId: lineId.value,
              patternId: pattern.id.value,
              linkedTo: link?.to.id.value ?? null,
              reason: link?.reason ?? null,
            },
            link
              ? 'Pattern linking: linked a pattern to another with overlapping evidence'
              : 'Pattern linking: a pattern no longer overlaps the one it was linked to',
          );
        }
      }
    });
  }

  // A person unlinks a pattern from the others it was linked with. It is filed on its own from now on, and never linked to them again.
  unlink(patternId: PatternId): Promise<Pattern> {
    return this.transaction
      .inTransaction(async () => {
        const found = await this.patterns.find(patternId);

        if (!found) {
          throw new UnknownPatternError(patternId.value);
        }

        const onLine = await this.patterns.ofLineLocked(found.lineId);
        const pattern = onLine.find((each) => each.id.equals(patternId));

        if (!pattern) {
          throw new UnknownPatternError(patternId.value);
        }

        const lead = leadOf(pattern, onLine);
        const group = [lead, ...followersOf(lead, onLine)].filter(
          (each) => !each.id.equals(pattern.id),
        );

        if (group.length === 0) {
          throw new InvalidPatternError(
            'is unlinked only while it is linked to another pattern',
          );
        }

        // Unlinking the lead leaves the others linked to each other: they move under the next of them.
        const others =
          lead === pattern
            ? group.map((each) => each.separated([pattern]))
            : [lead.separated([pattern])];
        const separated = pattern.separated(group);

        await this.patterns.save(separated);

        for (const each of others) {
          await this.patterns.save(each);
        }

        this.logger.info(
          { lineId: pattern.lineId.value, patternId: pattern.id.value },
          'Pattern linking: a person unlinked a pattern',
        );

        return separated;
      })
      .then(async (separated) => {
        // The unlink holds; the others are linked again now, or by the next pass if this fails.
        try {
          await this.linked(separated.lineId);
        } catch (error) {
          this.logger.warn(
            { err: error, lineId: separated.lineId.value },
            'Pattern linking: not linking the line again after an unlink',
          );
        }

        return (await this.patterns.find(separated.id)) ?? separated;
      });
  }

  // A pattern that waits for the team joins the task its lead is filed to.
  private joined(pattern: Pattern, lead: Pattern, now: Date): Pattern {
    const taskId = lead.state === 'filed' ? lead.fixedIn : null;

    return taskId !== null && pattern.state === 'surfaced'
      ? pattern.filed({ kind: 'task', taskId }, now)
      : pattern;
  }
}
