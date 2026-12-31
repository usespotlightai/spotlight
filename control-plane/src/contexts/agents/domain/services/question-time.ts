import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';

const MINUTE_MS = 60_000;

const WORKS_AT_MOST_MINUTES = 10;

const WORKS_AT_MOST_MS = WORKS_AT_MOST_MINUTES * MINUTE_MS;

const BEGINS_WITHIN_MINUTES = 15;

const BEGINS_WITHIN_MS = BEGINS_WITHIN_MINUTES * MINUTE_MS;

/** How long the run of a question, or of a view, may take before people go on without the agent. */
export const QuestionTime = {
  WORKS_AT_MOST_MINUTES,
  BEGINS_WITHIN_MINUTES,

  /** Those that moved at this moment or after it have time left. */
  hasLeftSince(now: Date): Date {
    return new Date(now.getTime() - WORKS_AT_MOST_MS + 1);
  },

  /** Its run works since then, counted over all its attempts. */
  isUpFor(firstStartedAt: Date, now: Date): boolean {
    return now.getTime() - firstStartedAt.getTime() >= WORKS_AT_MOST_MS;
  },

  /** Nothing has begun for it yet. It counts from its newest run, or from when it was let go. */
  waitsTooLong(wakeUp: WakeUp, now: Date): boolean {
    return now.getTime() - wakeUp.movedAt.getTime() >= BEGINS_WITHIN_MS;
  },
};
