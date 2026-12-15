import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';

export const REVIEWS_TO_REREAD = Symbol('REVIEWS_TO_REREAD');

// Agents' reviews recorded or classified before grouping told the reviewer's own words from what Spotlight found under its note, or from how it asked the agent to check the work again, until they are read again in the reviewer's own words (R11-P3-59).
export interface ReviewsToRereadRepository {
  // Those due by `now`, the oldest first.
  due(limit: number, now: Date): Promise<Correction[]>;
  // A pattern holding it keeps its members a while: it is tried again at `at`.
  heldUntil(id: CorrectionId, at: Date): Promise<void>;
  reread(id: CorrectionId): Promise<void>;
}
