import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { ReviewsToRereadRepository } from '@maintenance/domain/repositories/reviews-to-reread.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';

const AT_ONCE = 50;

const HELD_RETRY_MS = 10 * 60_000;

type Outcome = 'reworded' | 'unchanged' | 'held';

// Puts agents' reviews recorded with what Spotlight found under the reviewer's note in the reviewer's own words. One classified as a mistake leaves its patterns and is grouped again on those words, so the reviewer's own unconfirmed checks no longer count against the run it reviewed (R11-P3-59).
export class ReviewsInOwnWords implements PendingJobsPort {
  readonly name = 'Agent reviews in their own words';

  constructor(
    private readonly reviews: ReviewsToRereadRepository,
    private readonly corrections: Pick<CorrectionRepository, 'save'>,
    private readonly patterns: Pick<PatternRepository, 'ofLineLocked' | 'save'>,
    private readonly groupings: Pick<TaskGroupingRepository, 'ofTask' | 'save'>,
    private readonly work: Pick<WorkPort, 'ownWordsAt'>,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  async processDue(): Promise<void> {
    const now = this.clock.now();
    const due = await this.reviews.due(AT_ONCE, now);

    if (due.length === 0) {
      return;
    }

    const outcomes: Outcome[] = [];

    for (const each of due) {
      const position = each.notePosition;
      const words =
        position === null
          ? null
          : await this.work.ownWordsAt(each.taskId, position);

      outcomes.push(
        await this.transaction.inTransaction(() =>
          this.reworded(each, words, now),
        ),
      );
    }

    this.logger.info(
      {
        reworded: outcomes.filter((each) => each === 'reworded').length,
        held: outcomes.filter((each) => each === 'held').length,
      },
      'Put agent reviews in the reviewer’s own words',
    );
  }

  private async reworded(
    correction: Correction,
    words: string | null,
    now: Date,
  ): Promise<Outcome> {
    const reworded =
      words === null
        ? correction
        : correction.groupedAgainInReviewersWords(words);

    if (reworded === correction) {
      await this.reviews.reread(correction.id);
      return 'unchanged';
    }

    const regrouped = correction.classified && !reworded.classified;

    if (regrouped) {
      const holding = (
        await this.patterns.ofLineLocked(correction.lineId)
      ).filter((each) => each.has(correction.id));

      // A pattern being filed or fixed keeps its members a while: the review is tried again later.
      if (holding.some((each) => each.holdsFoundCauses)) {
        await this.reviews.heldUntil(
          correction.id,
          new Date(now.getTime() + HELD_RETRY_MS),
        );
        return 'held';
      }

      for (const pattern of holding) {
        const without = pattern.without(correction.id, now);

        if (without !== pattern) {
          await this.patterns.save(without);
        }
      }
    }

    await this.corrections.save(reworded);
    await this.reviews.reread(correction.id);

    if (regrouped) {
      const grouping = await this.groupings.ofTask(correction.taskId);
      const again = grouping?.decidedAgain();

      if (grouping && again && again !== grouping) {
        await this.groupings.save(again);
      }
    }

    return 'reworded';
  }
}
