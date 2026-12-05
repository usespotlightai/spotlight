import {
  claimShareOf,
  claimsHold,
  claimsPass,
  failedMustHoldOf,
  isMustHoldAmong,
  isPassThreshold,
  mustHoldAt,
  passesAt,
  thresholdResultsOf,
} from '@shared-kernel/domain/value-objects/claim-share';
import { describe, expect, it } from 'vitest';

describe('claim share', () => {
  it('counts the share of met claims', () => {
    expect(claimShareOf([true, false, true, true])).toBe(0.75);
  });

  it('passes a share that reaches the threshold within rounding', () => {
    expect(passesAt(claimShareOf([true, true, false]), 2 / 3)).toBe(true);
    expect(passesAt(0.5, 0.6)).toBe(false);
  });

  it('takes a pass threshold above 0, up to 1', () => {
    expect([0.01, 0.5, 1].map(isPassThreshold)).toEqual([true, true, true]);
    expect([0, -0.1, 1.1, Number.NaN].map(isPassThreshold)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it('never passes an empty list of claims', () => {
    expect(claimsPass([], 0)).toBe(false);
  });
});

describe('must-hold claims (DOP-66)', () => {
  const marks = (
    results: readonly boolean[],
    mustHold: readonly number[],
    inapplicable: readonly number[] = [],
  ) => ({ results, mustHold, inapplicable });

  it('fail a run on their own, whatever the threshold', () => {
    expect(claimsHold(marks([false, true, true, true, true], []), 0.8)).toBe(
      true,
    );
    expect(claimsHold(marks([false, true, true, true, true], [0]), 0.8)).toBe(
      false,
    );
    expect(failedMustHoldOf(marks([false, true, false], [0, 2]))).toEqual([
      0, 2,
    ]);
  });

  it('leave the threshold to the other claims', () => {
    expect(claimsHold(marks([true, true, false, false], [0]), 0.5)).toBe(false);
    expect(claimsHold(marks([true, true, true, false], [0]), 0.6)).toBe(true);
    expect(thresholdResultsOf(marks([true, true, false], [0]))).toEqual([
      true,
      false,
    ]);
  });

  it('decide alone where no other claim applies, and never fail where they do not apply', () => {
    expect(claimsHold(marks([true, false], [0], [1]), 1)).toBe(true);
    expect(claimsHold(marks([false, true], [0], [0]), 1)).toBe(true);
    expect(claimsHold(marks([false], [0]), 0.1)).toBe(false);
  });

  it('keep the threshold rule as it was without any', () => {
    expect(claimsHold(marks([true, true, false], []), 2 / 3)).toBe(
      claimsPass([true, true, false], 2 / 3),
    );
    expect(claimsHold(marks([true, false, false], []), 2 / 3)).toBe(false);
  });

  it('name claims of the judge, each once, wherever they are worded', () => {
    expect(isMustHoldAmong(['A.', 'B.'], ['B.'])).toBe(true);
    expect(isMustHoldAmong(['A.', 'B.'], ['C.'])).toBe(false);
    expect(isMustHoldAmong(['A.', 'B.'], ['A.', 'A.'])).toBe(false);
    expect(mustHoldAt(['A.', 'B.', 'A.'], ['A.'])).toEqual([0, 2]);
  });
});
