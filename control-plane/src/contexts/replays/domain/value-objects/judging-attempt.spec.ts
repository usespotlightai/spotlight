import {
  claimAttemptsOf,
  claimMarkOf,
  isJudgingAttempt,
  isProposalAttempt,
  OWN_WORK_ATTEMPT,
  proposalMarkOf,
} from '@replays/domain/value-objects/judging-attempt';
import { describe, expect, it } from 'vitest';

describe('judging attempts', () => {
  it('knows the run’s judging, its calibration, the two marks of a pattern claim, a judge proposal’s two marks and a calibration’s judging of own work, in order', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map(isJudgingAttempt)).toEqual([
      false,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
    expect(OWN_WORK_ATTEMPT).toBe(7);
    expect([claimMarkOf(3), claimMarkOf(4)]).toEqual([0, 1]);
    expect([claimAttemptsOf(1), claimAttemptsOf(2)]).toEqual([[3], [3, 4]]);
    expect([4, 5, 6].map(isProposalAttempt)).toEqual([false, true, true]);
    expect([proposalMarkOf(5), proposalMarkOf(6)]).toEqual([0, 1]);
  });
});
