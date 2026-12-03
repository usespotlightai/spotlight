import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { MaintenanceSlotsFullError } from '@maintenance/domain/exceptions/maintenance-slots-full.error';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { firstOf } from '@shared-kernel/domain/item-at';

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

// What a line that files patterns itself files next into a free slot: the highest ranked of those waiting, the longest waiting first among equals.
export const filedNext = (
  patterns: readonly Pattern[],
  maxOpen: number,
  now: Date,
  passedOver: readonly PatternId[] = [],
): Pattern | null => {
  if (slotsFull(patterns, maxOpen)) {
    return null;
  }

  const waiting = patterns
    .filter(
      (each) =>
        each.filesAutomatically &&
        each.filingBlock(now) === null &&
        !passedOver.some((id) => id.equals(each.id)),
    )
    .sort(
      (a, b) =>
        b.rank(now) - a.rank(now) ||
        (a.surfacedAt?.getTime() ?? 0) - (b.surfacedAt?.getTime() ?? 0),
    );

  return firstOf(waiting) ?? null;
};
