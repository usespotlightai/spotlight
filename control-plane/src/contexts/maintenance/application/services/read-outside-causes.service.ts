import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { BaseMovedCauses } from '@maintenance/application/services/base-moved-causes.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { CorrectionVersionConflictError } from '@maintenance/domain/exceptions/correction-version-conflict.error';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import { TaskGroupingVersionConflictError } from '@maintenance/domain/exceptions/task-grouping-version-conflict.error';
import type {
  CorrectionRepository,
  UnreadCause,
} from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import type { OutsideCause } from '@maintenance/domain/services/outside-cause';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { itemAt } from '@shared-kernel/domain/item-at';

const AT_ONCE = 20;

const RETRY_MS = 10 * 60_000;

type Read = OutsideCause | null | 'unanswered';

type Outcome = 'own' | 'moved' | 'held' | 'unread' | 'unanswered';

// Reads by commit order whether agent-review feedback recorded earlier came of its base moving, and groups one that did again with the cause known.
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

  #after: Correction | null = null;

  #leftThisPass = 0;

  #restsUntil: Date | null = null;

  async processDue(): Promise<void> {
    const now = this.clock.now();

    if (this.#restsUntil && now.getTime() < this.#restsUntil.getTime()) {
      return;
    }

    const due = await this.corrections.causeUnread(AT_ONCE, this.#after);
    const outcomes: Outcome[] = [];

    for (const each of due) {
      const outcome = await this.outcomeOf(each);

      if (outcome === 'unanswered') {
        this.#restsUntil = new Date(now.getTime() + RETRY_MS);
        this.logger.info(
          { read: outcomes.length },
          'GitHub did not say whether agent-review feedback came of its base moving; reading again later',
        );
        return;
      }

      outcomes.push(outcome);
    }

    const left = outcomes.filter(
      (each) => each === 'held' || each === 'unread',
    ).length;

    this.#leftThisPass += left;

    if (due.length < AT_ONCE) {
      this.#restsUntil =
        this.#leftThisPass > 0 ? new Date(now.getTime() + RETRY_MS) : null;
      this.#after = null;
      this.#leftThisPass = 0;
    } else {
      this.#after = itemAt(due, due.length - 1)?.correction ?? null;
    }

    if (due.length > 0) {
      this.logger.info(
        {
          read: due.length,
          moved: outcomes.filter((each) => each === 'moved').length,
          left,
        },
        'Read whether agent-review feedback recorded earlier came of its base moving',
      );
    }
  }

  private async outcomeOf(unread: UnreadCause): Promise<Outcome> {
    const { correction } = unread;
    const read = unread.found ?? (await this.read(correction));

    if (read === 'unanswered') {
      return 'unanswered';
    }

    if (read === null) {
      await this.corrections.causeRead([correction.id]);
      return 'own';
    }

    try {
      const held = await this.transaction.inTransaction(() =>
        this.recorded(correction, read),
      );

      if (held && unread.found === null) {
        await this.corrections.causeFound(correction.id, read);
      }
      return held ? 'held' : 'moved';
    } catch (error) {
      if (
        error instanceof CorrectionVersionConflictError ||
        error instanceof PatternVersionConflictError ||
        error instanceof TaskGroupingVersionConflictError
      ) {
        if (unread.found === null) {
          await this.corrections.causeFound(correction.id, read);
        }
        return 'unread';
      }
      throw error;
    }
  }

  private async read(correction: Correction): Promise<Read> {
    const task = await this.work.task(correction.taskId);

    if (!task) {
      return null;
    }

    try {
      return await this.causes.of(task, correction.runId, correction.at);
    } catch (error) {
      this.logger.warn(
        { err: error, correctionId: correction.id.value },
        'Could not read whether agent-review feedback came of its base moving',
      );
      return 'unanswered';
    }
  }

  // Whether a pattern being filed or fixed holds the correction, so it is tried again later.
  private async recorded(
    correction: Correction,
    cause: OutsideCause,
  ): Promise<boolean> {
    const holding = (
      await this.patterns.ofLineLocked(correction.lineId)
    ).filter((each) => each.has(correction.id));

    if (holding.some((each) => each.holdsFoundCauses)) {
      return true;
    }

    for (const pattern of holding) {
      const without = pattern.without(correction.id);

      if (without !== pattern) {
        await this.patterns.save(without);
      }
    }

    const caused = correction.causedOutside(cause);

    if (caused !== correction) {
      await this.corrections.save(caused);
    }
    await this.corrections.causeRead([correction.id]);

    const grouping = await this.groupings.ofTask(correction.taskId);
    const again = grouping?.decidedAgain();

    if (grouping && again && again !== grouping) {
      await this.groupings.save(again);
    }

    return false;
  }
}
