import {
  MIN_MATCHED_RUNS,
  passRuleOf,
} from '@replays/domain/services/accepted-pass-rule';
import { reasonOf } from '@replays/domain/value-objects/entry-reason';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import type { EntryOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const CLAIMS = Array.from({ length: 10 }, (_, at) => `Claim ${at}.`);

const verdictOf = (
  missed: readonly number[],
  reference = true,
  inapplicable: readonly number[] = [],
  mustHold: readonly string[] = [],
) =>
  JudgeVerdict.of({
    mustHold,
    reference,
    claimResults: CLAIMS.map(
      (_, at) => !missed.includes(at) && !inapplicable.includes(at),
    ),
    claims: CLAIMS,
    passThreshold: 1,
    model: 'judge',
    reasons: [],
    guidance: null,
    inapplicable,
  });

interface Run {
  readonly verdict: JudgeVerdict | null;
  readonly checkFailed?: boolean;
}

const ruleOf = (runs: readonly Run[]) => {
  const entries = runs.map((run, position) =>
    partial<EntryOutcome>({
      position,
      succeeded: !run.checkFailed && (run.verdict?.passes ?? false),
      reasons: run.checkFailed
        ? [reasonOf('check-failed')]
        : run.verdict?.passes
          ? [reasonOf('judged')]
          : [reasonOf('judge-failed')],
    }),
  );

  return passRuleOf(entries, (position) => runs[position]?.verdict ?? null);
};

const times = (count: number, run: Run): Run[] =>
  Array.from({ length: count }, () => run);

describe('passRuleOf', () => {
  it('points to the claim share most runs that matched the accepted change reach', () => {
    const rule = ruleOf([
      ...times(10, { verdict: verdictOf([]) }),
      ...times(8, { verdict: verdictOf([1]) }),
      ...times(4, { verdict: verdictOf([1, 9]) }),
      ...times(2, { verdict: verdictOf([1, 3, 9]) }),
      ...times(4, { verdict: verdictOf([0, 1, 2], false) }),
    ]);

    expect(rule).toEqual({
      claims: 10,
      matchedRuns: 24,
      claimsMet: [24, 10, 24, 22, 24, 24, 24, 24, 24, 18],
      passThreshold: 0.8,
      succeededAtThreshold: 22,
    });
  });

  it('never passes a run the accepted change was not matched by, or one a check failed', () => {
    const rule = ruleOf([
      ...times(MIN_MATCHED_RUNS, { verdict: verdictOf([4]) }),
      { verdict: verdictOf([], false) },
      { verdict: verdictOf([4]), checkFailed: true },
      { verdict: null, checkFailed: true },
    ]);

    expect(rule).toMatchObject({
      passThreshold: 0.9,
      succeededAtThreshold: MIN_MATCHED_RUNS,
    });
  });

  it('reads a claim that does not apply as neither met nor missed', () => {
    const rule = ruleOf([
      ...times(MIN_MATCHED_RUNS, { verdict: verdictOf([], true, [3]) }),
      ...times(2, { verdict: verdictOf([1], true, [3]) }),
    ]);

    expect(rule).toMatchObject({
      claimsMet: [22, 20, 22, 22, 22, 22, 22, 22, 22, 22],
      passThreshold: 1,
      succeededAtThreshold: MIN_MATCHED_RUNS,
    });
  });

  it('points to no threshold with too few matched runs to tell', () => {
    expect(
      ruleOf(times(MIN_MATCHED_RUNS - 1, { verdict: verdictOf([1]) })),
    ).toMatchObject({
      matchedRuns: MIN_MATCHED_RUNS - 1,
      passThreshold: null,
      succeededAtThreshold: null,
    });
  });

  it('has nothing to say without a verdict', () => {
    expect(ruleOf([{ verdict: null, checkFailed: true }])).toBeNull();
  });

  it('reads the share on the claims that need not hold, and passes no run that fails a must-hold one (DOP-66)', () => {
    const holding = ['Claim 0.'];
    const rule = ruleOf([
      ...times(18, { verdict: verdictOf([], true, [], holding) }),
      ...times(2, { verdict: verdictOf([1], true, [], holding) }),
      ...times(4, { verdict: verdictOf([0], true, [], holding) }),
    ]);

    // 18 of 24 runs meet every claim, short of 85%; a share of 8 of 9 others adds 2, still short; the run that fails claim 0 reaches no share.
    expect(rule?.passThreshold).toBeNull();

    const reaching = ruleOf([
      ...times(19, { verdict: verdictOf([], true, [], holding) }),
      ...times(2, { verdict: verdictOf([1], true, [], holding) }),
      ...times(2, { verdict: verdictOf([0], true, [], holding) }),
    ]);

    expect(reaching).toMatchObject({
      matchedRuns: 23,
      passThreshold: 8 / 9,
      succeededAtThreshold: 21,
    });
  });
});
