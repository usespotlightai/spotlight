import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { slotsFull } from '@maintenance/domain/services/maintenance-slots';
import {
  filingKindOf,
  searchAskerOf,
} from '@maintenance/domain/services/pattern-links';

export const FILING_BLOCKS = [
  'may-not-file',
  'not-waiting',
  'search-asked',
  'search-refused',
  'no-station',
  'slots-full',
] as const;

export type FilingBlock = (typeof FILING_BLOCKS)[number];

export interface FilingLine {
  readonly hasStation: boolean;
  readonly maxOpen: number;
}

export const filingBlockOf = (
  pattern: Pattern,
  line: FilingLine,
  onLine: readonly Pattern[],
  now: Date,
  mayFile: boolean,
): FilingBlock | null => {
  if (!mayFile) {
    return 'may-not-file';
  }

  const own = pattern.filingBlock(now);

  if (own !== null) {
    return own;
  }

  if (searchAskerOf(pattern, onLine).searchRefusal !== null) {
    return 'search-refused';
  }

  // One linked under a pattern that goes to a search goes there with it, and a search holds no task slot.
  if (filingKindOf(pattern, onLine) !== 'task') {
    return null;
  }

  if (!line.hasStation) {
    return 'no-station';
  }

  return slotsFull(onLine, line.maxOpen) ? 'slots-full' : null;
};
