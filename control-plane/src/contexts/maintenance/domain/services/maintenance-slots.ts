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
