import type { CorrectionPattern } from '@maintenance/domain/aggregates/correction-pattern.aggregate';
import { MaintenanceSlotsFullError } from '@maintenance/domain/exceptions/maintenance-slots-full.error';

export const ensureSlotFree = (
  patterns: readonly CorrectionPattern[],
  maxOpen: number,
): void => {
  if (patterns.filter((each) => each.holdsSlot).length >= maxOpen) {
    throw new MaintenanceSlotsFullError(maxOpen);
  }
};
