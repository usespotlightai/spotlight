import type { CorrectionPattern } from '@maintenance/domain/aggregates/correction-pattern.aggregate';
import { MaintenanceSlotsFullError } from '@maintenance/domain/exceptions/maintenance-slots-full.error';

export const slotsFull = (
  patterns: readonly CorrectionPattern[],
  maxOpen: number,
): boolean => patterns.filter((each) => each.holdsSlot).length >= maxOpen;

export const ensureSlotFree = (
  patterns: readonly CorrectionPattern[],
  maxOpen: number,
): void => {
  if (slotsFull(patterns, maxOpen)) {
    throw new MaintenanceSlotsFullError(maxOpen);
  }
};
