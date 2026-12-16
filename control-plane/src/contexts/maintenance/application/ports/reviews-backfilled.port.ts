export const REVIEWS_BACKFILLED = Symbol('MAINTENANCE_REVIEWS_BACKFILLED');

// How far the backfill of missed reviews got: every review submitted before the time was recorded or found kept.
export interface ReviewsBackfilledPort {
  through(): Promise<Date | null>;
  // Never moves back.
  advance(through: Date): Promise<void>;
}
