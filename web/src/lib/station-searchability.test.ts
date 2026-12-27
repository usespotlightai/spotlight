import { describe, expect, it } from 'vitest';

import type { NotSearchableResponseDto } from '@/lib/api';
import { promptOf } from '@/lib/station-searchability';

const UNSTABLE: NotSearchableResponseDto = {
  kind: 'judge-unstable',
  reason: 'The station’s judge gave different verdicts for the same run.',
  todo: 'Make the judge’s claims more specific.',
  blocking: true,
  severity: 'warning',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

describe('promptOf', () => {
  it('offers to propose more exact claims only once every second verdict of the judge is in', () => {
    expect(promptOf(UNSTABLE)).toMatch(/Suggest more precise wording/);
    expect(promptOf({ ...UNSTABLE, pendingJudgings: 1 })).toBeNull();
  });
});
