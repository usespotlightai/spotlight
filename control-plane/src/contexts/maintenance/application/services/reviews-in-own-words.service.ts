import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { CorrectionVersionConflictError } from '@maintenance/domain/exceptions/correction-version-conflict.error';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import { TaskGroupingVersionConflictError } from '@maintenance/domain/exceptions/task-grouping-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type {
  ReviewPlace,
  ReviewsToRereadRepository,
} from '@maintenance/domain/repositories/reviews-to-reread.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { afterOneMoreOpen } from '@maintenance/domain/services/sorting-rounds';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';

const AT_ONCE = 50;

const HELD_RETRY_MS = 10 * 60_000;

type Outcome = 'reworded' | 'unchanged' | 'held';

// Puts agents' reviews recorded with what Spotlight found under the reviewer's note in the reviewer's own words. One classified as a mistake leaves its patterns and is grouped again on those words, so the reviewer's own unconfirmed checks no longer count against the run it reviewed (R11-P3-59).
export class ReviewsInOwnWords implements PendingJobsPort {
  readonly name = 'Agent reviews in their own words';

  readonly #entries: EntriesApart;

  constructor(
    private readonly reviews: ReviewsToRereadRepository,
    private readonly corrections: Pick<CorrectionRepository, 'save'>,
    private readonly patterns: Pick<PatternRepository, 'ofLineLocked' | 'save'>,
    private readonly groupings: Pick<
      TaskGroupingRepository,
      'ofTaskLocked' | 'save'
    >,
    private readonly work: Pick<WorkPort, 'ownWordsAt'>,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
    apart: EntriesApartOf,
  ) {
    this.#entries = apart.job(this.name);
  }

  async processDue(stopping?: AbortSignal): Promise<void> {
    const now = this.clock.now();
    const due = await this.reviews.due(AT_ONCE, now, this.#entries.resting());

    if (due.length === 0) {
      return;
    }

    const outcomes: Outcome[] = [];

    for (const each of due) {
      if (stopping?.aborted) {
        break;
      }

      const worked = await this.#entries.work(
        {
          key: each.id.value,
          about: { workspaceId: each.workspaceId.value },
        },
        () => this.readAgain(each, now),
      );

      if (worked.kind === 'done' && worked.value) {
        outcomes.push(worked.value);
      }
    }

    this.logger.info(
      {
        reworded: outcomes.filter((each) => each === 'reworded').length,
        held: outcomes.filter((each) => each === 'held').length,
      },
      'Put agent reviews in the reviewer’s own words',
    );
  }

  private async readAgain(
    { id }: ReviewPlace,
    now: Date,
  ): Promise<Outcome | null> {
    const review = await this.reviews.find(id);

    if (!review) {
      return null;
    }

    const position = review.notePosition;
    const words =
      position === null
        ? null
        : await this.work.ownWordsAt(review.taskId, position);

    try {
      return await this.transaction.inTransaction(() =>
        this.reworded(review, words, now),
      );
    } catch (error) {
      // Another writer was first: no fault of the review, so the next pass reads it again.
      if (
        error instanceof CorrectionVersionConflictError ||
        error instanceof PatternVersionConflictError ||
        error instanceof TaskGroupingVersionConflictError
      ) {
        this.logger.info(
          { correctionId: id.value },
          'Another writer changed a review or what it is part of first; the next pass reads it again',
        );
        return null;
      }

      throw error;
    }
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
      const grouping = await this.groupings.ofTaskLocked(correction.taskId);
      const again = grouping && afterOneMoreOpen(grouping);

      if (grouping && again && again !== grouping) {
        await this.groupings.save(again);
      }
    }

    return 'reworded';
  }
}
