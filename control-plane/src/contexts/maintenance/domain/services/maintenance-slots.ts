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

// How a line that files patterns itself fills its slots: an open maintenance task holds one, as does a pattern that waits for a station search, until the search proposed a change or ended.
export interface AutomaticFiling {
  readonly maxOpen: number;
  readonly searchesOver: readonly PatternId[];
  // It files to tasks only with a maintenance station, and to station searches only when it searches by itself.
  readonly tasks: boolean;
  readonly searches: boolean;
}

const holdsAutomaticSlot = (
  pattern: Pattern,
  filing: AutomaticFiling,
  now: Date,
): boolean =>
  pattern.holdsSlot ||
  (pattern.waitsForSearch(now) &&
    !filing.searchesOver.some((id) => id.equals(pattern.id)));

const filesNow = (
  pattern: Pattern,
  filing: AutomaticFiling,
  now: Date,
): boolean =>
  (filing.tasks && pattern.filesAutomatically) ||
  (filing.searches && pattern.searchesAutomatically(now));

// What a line that files patterns itself files next into a free slot: the highest ranked of those waiting, the longest waiting first among equals.
export const filedNext = (
  patterns: readonly Pattern[],
  filing: AutomaticFiling,
  now: Date,
  passedOver: readonly PatternId[] = [],
): Pattern | null => {
  if (
    patterns.filter((each) => holdsAutomaticSlot(each, filing, now)).length >=
    filing.maxOpen
  ) {
    return null;
  }

  const waiting = patterns
    .filter(
      (each) =>
        filesNow(each, filing, now) &&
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
