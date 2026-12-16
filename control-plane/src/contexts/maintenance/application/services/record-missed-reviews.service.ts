import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type {
  MissedReviewsPort,
  ReviewOnRecord,
} from '@maintenance/application/ports/missed-reviews.port';
import type { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import {
  type RecordCorrections,
  submittedReviewOf,
} from '@maintenance/application/services/record-corrections.service';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import { reviewKeyOf } from '@maintenance/domain/value-objects/correction-source';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

// A review newer than this is left to the webhook's own subscriber, which may not have recorded it yet.
export const LEFT_TO_THE_WEBHOOK_MS = 60 * 60_000;

// Records the reviews asking for changes that no correction keeps, as those dropped before R11-P3-3, by the rule the webhook's reviews follow now.
// Every review on record counts, not only those before R11-P3-3 merged, since an install drops them until it runs R11-P3-3; one already kept is skipped.
export class RecordMissedReviews {
  constructor(
    private readonly missed: MissedReviewsPort,
    private readonly corrections: Pick<CorrectionRepository, 'withKeyIn'>,
    private readonly withoutRun: Pick<CorrectionsWithoutRunPort, 'keptIn'>,
    private readonly recording: Pick<RecordCorrections, 'reviewed'>,
    private readonly retractions: Pick<CorrectionRetractions, 'reviewRecorded'>,
    private readonly wall: Pick<ClockPort, 'now'>,
    private readonly logger: LoggerPort,
  ) {}

  // How many it recorded, and how many it could not read or record, which a later pass tries again.
  async recordMissed(): Promise<{
    readonly recorded: number;
    readonly failed: number;
  }> {
    const onRecord = await this.missed.requestingChangesBefore(
      new Date(this.wall.now().getTime() - LEFT_TO_THE_WEBHOOK_MS),
    );
    let recorded = 0;
    let failed = 0;

    for (const review of onRecord) {
      if (await this.known(review)) {
        continue;
      }

      try {
        await this.record(review);
        recorded += (await this.known(review)) ? 1 : 0;
      } catch (error) {
        failed += 1;
        this.logger.warn(
          {
            err: error,
            pullRequest: review.pullRequest,
            reviewId: review.reviewId,
          },
          'Could not record a missed review asking for changes',
        );
      }
    }

    this.logger.info(
      { recorded, failed, reviews: onRecord.length },
      'Recorded missed reviews asking for changes',
    );

    return { recorded, failed };
  }

  private async record(onRecord: ReviewOnRecord): Promise<void> {
    const said = await this.missed.read(onRecord);
    const review = said && submittedReviewOf(said, onRecord.at);

    if (!review) {
      return;
    }

    await this.recording.reviewed(review);
    await this.retractions.reviewRecorded(
      review.workspaceId,
      review.pullRequest,
      review.reviewId,
    );
  }

  // Recorded on a run, or kept without one.
  private async known(review: ReviewOnRecord): Promise<boolean> {
    const key = reviewKeyOf(review.reviewId);

    return (
      (await this.corrections.withKeyIn(review.workspaceId, key)).length > 0 ||
      (await this.withoutRun.keptIn(review.workspaceId, key))
    );
  }
}
