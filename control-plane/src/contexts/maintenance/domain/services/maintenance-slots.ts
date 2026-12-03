import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { MaintenanceSlotsFullError } from '@maintenance/domain/exceptions/maintenance-slots-full.error';

export const slotsFull = (
  patterns: readonly Pattern[],
  maxOpen: number,
): boolean => patterns.filter((each) => each.holdsSlot).length >= maxOpen;

export const ensureSlotFree = (
  patterns: readonly Pattern[],
  maxOpen: number,
): void => {
  if (slotsFull(patterns, maxOpen)) {
    throw new MaintenanceSlotsFullError(maxOpen);
  }
};

// What a line that files patterns itself files into its free slots: the highest ranked of those waiting, the longest waiting first among equals.
export const filedNext = (
  patterns: readonly Pattern[],
  maxOpen: number,
  now: Date,
): Pattern[] => {
  const free = maxOpen - patterns.filter((each) => each.holdsSlot).length;

  if (free <= 0) {
    return [];
  }

  return patterns
    .filter((each) => each.filesAutomatically && each.filingBlock(now) === null)
    .sort(
      (a, b) =>
        b.rank(now) - a.rank(now) ||
        (a.surfacedAt?.getTime() ?? 0) - (b.surfacedAt?.getTime() ?? 0),
    )
    .slice(0, free);
};
