import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { BaseMovedCauses } from '@maintenance/application/services/base-moved-causes.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import type { OutsideCause } from '@maintenance/domain/services/outside-cause';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { itemAt } from '@shared-kernel/domain/item-at';

const MAX_AT_ONCE = 50;

const RETRY_MS = 10 * 60_000;

type Read =
  | { readonly kind: 'read'; readonly cause: OutsideCause | null }
  | { readonly kind: 'unread' };

// Reads by commit order whether review feedback recorded before Spotlight did so was caused by its base moving. One that was leaves its patterns and is grouped again with the cause known, so it faults its run only for what it names beside the conflict.
export class ReadOutsideCauses implements PendingJobsPort {
  readonly name = 'Outside cause reading';

  constructor(
    private readonly corrections: CorrectionRepository,
    private readonly patterns: PatternRepository,
    private readonly groupings: TaskGroupingRepository,
    private readonly work: Pick<WorkPort, 'task'>,
    private readonly causes: BaseMovedCauses,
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

    let moved = 0;
    let unread = 0;
    let after: Correction | null = null;

    for (;;) {
      const due = await this.corrections.causeUnread(MAX_AT_ONCE, after);
      const last = itemAt(due, due.length - 1);

      if (!last) {
        break;
      }

      for (const correction of due) {
        const read = await this.read(correction);

        if (read.kind === 'unread') {
          unread += 1;
          continue;
        }

        const held = await this.transaction.inTransaction(() =>
          this.recorded(correction, read.cause),
        );

        if (held) {
          unread += 1;
        } else if (read.cause !== null) {
          moved += 1;
        }
      }

      after = last;

      if (due.length < MAX_AT_ONCE) {
        break;
      }
    }

    this.#restsUntil = unread > 0 ? new Date(now.getTime() + RETRY_MS) : null;

    if (moved > 0 || unread > 0) {
      this.logger.info(
        { moved, unread },
        'Read whether review feedback recorded earlier was caused by its base moving',
      );
    }
  }

  private async read(correction: Correction): Promise<Read> {
    const task = await this.work.task(correction.taskId);

    if (!task) {
      return { kind: 'read', cause: null };
    }

    try {
      return {
        kind: 'read',
        cause: await this.causes.of(task, correction.runId),
      };
    } catch (error) {
      if (error instanceof UpstreamError && !error.retryable) {
        return { kind: 'read', cause: null };
      }

      this.logger.warn(
        { err: error, correctionId: correction.id.value },
        'Could not read whether review feedback was caused by its base moving',
      );
      return { kind: 'unread' };
    }
  }

  // Whether a pattern being filed or fixed holds the correction, so it is read again later.
  private async recorded(
    correction: Correction,
    cause: OutsideCause | null,
  ): Promise<boolean> {
    const caused =
      cause === null ? correction : correction.causedOutside(cause);

    if (caused === correction) {
      await this.corrections.causeRead([correction.id]);
      return false;
    }

    const holding = (
      await this.patterns.ofLineLocked(correction.lineId)
    ).filter((each) => each.has(correction.id));

    if (holding.some((each) => each.keepsMembers)) {
      return true;
    }

    for (const pattern of holding) {
      await this.patterns.save(pattern.without(correction.id));
    }

    await this.corrections.save(caused);
    await this.corrections.causeRead([correction.id]);

    const grouping = await this.groupings.ofTask(correction.taskId);
    const again = grouping?.decidedAgain();

    if (grouping && again && again !== grouping) {
      await this.groupings.save(again);
    }

    return false;
  }
}
