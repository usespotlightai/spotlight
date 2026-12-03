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

// How a line that files patterns itself fills its slots. Maintenance tasks and station searches each have their own: an open maintenance task holds a task slot, and a pattern that waits for a station search holds a search slot, until the search proposed a change or ended.
export interface AutomaticFiling {
  readonly maxOpen: number;
  readonly searchMaxOpen: number;
  readonly searchesOver: readonly PatternId[];
  // It files to tasks only with a maintenance station, and to station searches only when it searches by itself.
  readonly tasks: boolean;
  readonly searches: boolean;
}

const holdsSearchSlot = (
  pattern: Pattern,
  filing: AutomaticFiling,
  now: Date,
): boolean =>
  pattern.waitsForSearch(now) &&
  !filing.searchesOver.some((id) => id.equals(pattern.id));

// What a line that files patterns itself files next into a free slot: the highest ranked of those waiting for a pool with a free slot, the longest waiting first among equals.
export const filedNext = (
  patterns: readonly Pattern[],
  filing: AutomaticFiling,
  now: Date,
  passedOver: readonly PatternId[] = [],
): Pattern | null => {
  const tasks = filing.tasks && !slotsFull(patterns, filing.maxOpen);
  const searches =
    filing.searches &&
    patterns.filter((each) => holdsSearchSlot(each, filing, now)).length <
      filing.searchMaxOpen;
  const waiting = patterns
    .filter(
      (each) =>
        ((tasks && each.filesAutomatically) ||
          (searches && each.searchesAutomatically(now))) &&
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
