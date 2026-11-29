import type { CorrectionPattern } from '@maintenance/domain/aggregates/correction-pattern.aggregate';
import { slotsFull } from '@maintenance/domain/services/maintenance-slots';

export const FILING_BLOCKS = [
  'not-waiting',
  'search-asked',
  'no-station',
  'slots-full',
] as const;

export type FilingBlock = (typeof FILING_BLOCKS)[number];

export interface FilingLine {
  readonly hasStation: boolean;
  readonly maxOpen: number;
}

export const filingBlockOf = (
  pattern: CorrectionPattern,
  line: FilingLine,
  onLine: readonly CorrectionPattern[],
  now: Date,
): FilingBlock | null => {
  const own = pattern.filingBlock(now);

  if (own !== null || pattern.type !== 'codebase') {
    return own;
  }

  if (!line.hasStation) {
    return 'no-station';
  }

  return slotsFull(onLine, line.maxOpen) ? 'slots-full' : null;
};
