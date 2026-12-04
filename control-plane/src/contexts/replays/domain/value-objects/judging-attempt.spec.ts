import {
  claimMarkOf,
  isJudgingAttempt,
} from '@replays/domain/value-objects/judging-attempt';
import { describe, expect, it } from 'vitest';

describe('judging attempts', () => {
  it('knows the run’s judging, its calibration and the two marks of a pattern claim, in order', () => {
    expect([0, 1, 2, 3, 4, 5].map(isJudgingAttempt)).toEqual([
      false,
      true,
      true,
      true,
      true,
      false,
    ]);
    expect([claimMarkOf(3), claimMarkOf(4)]).toEqual([0, 1]);
  });
});
