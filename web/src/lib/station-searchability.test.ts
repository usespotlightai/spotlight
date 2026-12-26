import { describe, expect, it } from 'vitest';

import type { NotSearchableResponseDto } from '@/lib/api';
import { promptOf } from '@/lib/station-searchability';

const UNSTABLE: NotSearchableResponseDto = {
  kind: 'judge-unstable',
  reason: 'The judge does not give the same verdict twice.',
  todo: 'Please make the claims of the judge more exact.',
  blocking: true,
  severity: 'warning',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

describe('promptOf', () => {
  it('offers to propose more exact claims only once every second verdict of the judge is in', () => {
    expect(promptOf(UNSTABLE)).toMatch(/Propose more exact wording/);
    expect(promptOf({ ...UNSTABLE, pendingJudgings: 1 })).toBeNull();
  });
});
