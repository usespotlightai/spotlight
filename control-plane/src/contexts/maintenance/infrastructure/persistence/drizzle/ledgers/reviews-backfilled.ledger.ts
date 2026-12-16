import type { ReviewsBackfilledPort } from '@maintenance/application/ports/reviews-backfilled.port';
import { reviewsBackfilled } from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { eq, sql } from 'drizzle-orm';

const MISSED_REVIEWS = 'missed-reviews';

@Injectable()
export class DrizzleReviewsBackfilled implements ReviewsBackfilledPort {
  constructor(private readonly context: DrizzleContext) {}

  async through(): Promise<Date | null> {
    const rows = await this.context.db
      .select({ through: reviewsBackfilled.through })
      .from(reviewsBackfilled)
      .where(eq(reviewsBackfilled.key, MISSED_REVIEWS))
      .limit(1);

    return firstOf(rows)?.through ?? null;
  }

  async advance(through: Date): Promise<void> {
    await this.context.db
      .insert(reviewsBackfilled)
      .values({ key: MISSED_REVIEWS, through })
      .onConflictDoUpdate({
        target: reviewsBackfilled.key,
        set: {
          through: sql`greatest(${reviewsBackfilled.through}, excluded.through)`,
        },
      });
  }
}
