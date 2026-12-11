import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { MaintenanceSlotsFullError } from '@maintenance/domain/exceptions/maintenance-slots-full.error';
import { patternSignalOf } from '@maintenance/domain/services/pattern-signal';
import { searchAgainOf } from '@maintenance/domain/services/search-again';
import {
  FAILURE_MODES,
  failsOnlyLive,
} from '@maintenance/domain/value-objects/failure-mode';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { firstOf } from '@shared-kernel/domain/item-at';

// Linked patterns filed to one task hold one slot between them.
export const slotsFull = (
  patterns: readonly Pattern[],
  maxOpen: number,
): boolean =>
  new Set(
    patterns
      .filter((each) => each.holdsSlot)
      .map((each) => each.fixedIn?.value ?? each.id.value),
  ).size >= maxOpen;

// A pattern linked under another that is still on the line is filed with that one, never on its own.
const followsAnother = (
  pattern: Pattern,
  patterns: readonly Pattern[],
): boolean => {
  const to = pattern.link?.to;

  return to !== undefined && patterns.some((each) => each.id.equals(to));
};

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

// A pattern no replay can show only gets a change proposed for a canary, which replays little and ends after one iteration: it takes a slot of its own, so it never keeps a replay search waiting.
const CANARY_PROPOSALS_OPEN = 1;

// By its failure mode, so that it stays in one pool from asking through holding the slot.
const proposesForCanary = (pattern: Pattern): boolean => {
  const { evidence } = pattern;

  if (evidence.source !== 'usage') {
    return false;
  }

  const defined = patternSignalOf(pattern);

  return (
    FAILURE_MODES[evidence.finding.detector].gate === 'no' ||
    (defined.observable && failsOnlyLive(defined.signal))
  );
};

const holdsSearchSlot = (
  pattern: Pattern,
  filing: AutomaticFiling,
  now: Date,
): boolean =>
  pattern.waitsForSearch(now) &&
  !filing.searchesOver.some((id) => id.equals(pattern.id));

// Linked patterns that went to one station search hold one slot between them, that of the pattern that asked for it.
const searchSlotFree = (
  patterns: readonly Pattern[],
  filing: AutomaticFiling,
  now: Date,
  forCanary: boolean,
): boolean => {
  // The pool of a shared search is that of the pattern that asked for it.
  const askerOf = (pattern: Pattern): Pattern =>
    patterns.find((each) => each.id.equals(pattern.searchAsk)) ?? pattern;

  return (
    new Set(
      patterns
        .filter(
          (each) =>
            holdsSearchSlot(each, filing, now) &&
            proposesForCanary(askerOf(each)) === forCanary,
        )
        .map((each) => each.searchAsk.value),
    ).size < (forCanary ? CANARY_PROPOSALS_OPEN : filing.searchMaxOpen)
  );
};

// What a line that files patterns itself files next into a free slot: the highest ranked of those waiting for a pool with a free slot, the longest waiting first among equals. A pattern a replay search can prove goes before one only a canary can, since a station runs one search at a time.
export const filedNext = (
  patterns: readonly Pattern[],
  filing: AutomaticFiling,
  now: Date,
  passedOver: readonly PatternId[] = [],
): Pattern | null => {
  const tasks = filing.tasks && !slotsFull(patterns, filing.maxOpen);
  const searches = {
    replay: filing.searches && searchSlotFree(patterns, filing, now, false),
    canary: filing.searches && searchSlotFree(patterns, filing, now, true),
  };
  const searched = (pattern: Pattern): boolean =>
    (pattern.searchesAutomatically(now) ||
      searchAgainOf(pattern, now) !== null) &&
    searches[proposesForCanary(pattern) ? 'canary' : 'replay'];
  const lastForCanary = (pattern: Pattern): number =>
    pattern.filesTo === 'search' && proposesForCanary(pattern) ? 1 : 0;
  const waiting = patterns
    .filter(
      (each) =>
        ((tasks && each.filesAutomatically) || searched(each)) &&
        each.filingBlock(now) === null &&
        !followsAnother(each, patterns) &&
        !passedOver.some((id) => id.equals(each.id)),
    )
    .sort(
      (a, b) =>
        lastForCanary(a) - lastForCanary(b) ||
        b.rank(now) - a.rank(now) ||
        (a.surfacedAt?.getTime() ?? 0) - (b.surfacedAt?.getTime() ?? 0),
    );

  return firstOf(waiting) ?? null;
};
