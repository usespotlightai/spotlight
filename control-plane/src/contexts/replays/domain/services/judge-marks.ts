import { Money } from '@replays/domain/value-objects/money.vo';

// What one judge session marking a run is expected to cost: about the 90th percentile of change judgings.
const MARK_ESTIMATE = 0.15;

const DAY_MS = 24 * 60 * 60_000;

// Judge sessions whose verdicts have not all come back by then are no longer waited for.
export const MARKS_AWAITED_FOR_MS = 2 * DAY_MS;

export const marksEstimateOf = (sessions: number, currency: string): Money =>
  Money.of(sessions * MARK_ESTIMATE, currency);
