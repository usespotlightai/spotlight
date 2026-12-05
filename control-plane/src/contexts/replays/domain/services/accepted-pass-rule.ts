import type { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import type { EntryOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import {
  claimShareOf,
  thresholdResultsOf,
} from '@shared-kernel/domain/value-objects/claim-share';

// Runs that did what the accepted change did are what people accepted, done
// again: the pass threshold is the claim share this many of them reach. The
// default-on exit criterion lets replay sit 15 points under live.
const ACCEPTED_RUNS_REACHING = 0.85;

export const MIN_MATCHED_RUNS = 20;

/** The pass rule replays of tasks people accepted point to. */
export interface PassRule {
  readonly claims: number;
  /** Scored runs whose change the judge found to do what the accepted one did. */
  readonly matchedRuns: number;
  /** For each claim, how many of the matched runs met it or found it did not apply. */
  readonly claimsMet: readonly number[];
  /** Null with too few matched runs to tell. */
  readonly passThreshold: number | null;
  /** Of every scored run, those that would succeed at that threshold. */
  readonly succeededAtThreshold: number | null;
}

interface Scored {
  readonly succeeded: boolean;
  readonly onlyTheJudgeFailed: boolean;
  readonly verdict: JudgeVerdict | null;
}

interface Judged extends Scored {
  readonly verdict: JudgeVerdict;
}

export const successAtThresholdOf = (
  rule: PassRule,
  runs: number,
): number | null =>
  rule.succeededAtThreshold === null || runs === 0
    ? null
    : rule.succeededAtThreshold / runs;

const thresholdOf = (matched: readonly Judged[]): number | null => {
  if (matched.length < MIN_MATCHED_RUNS) {
    return null;
  }

  const shares = matched.map((each) => {
    const others = thresholdResultsOf(each.verdict.marks);

    return others.length === 0 ? 1 : claimShareOf(others);
  });

  // Shares count only the claims that apply and need not hold, so the steps are the shares runs reached; a run that fails a must-hold claim reaches none.
  const steps = [...new Set(shares)]
    .filter((share) => share > 0)
    .sort((one, other) => other - one);

  for (const threshold of steps) {
    const reaching = matched.filter((each) =>
      each.verdict.passesAt(threshold),
    ).length;

    if (reaching >= ACCEPTED_RUNS_REACHING * matched.length) {
      return threshold;
    }
  }

  return null;
};

const succeedsAt = (each: Scored, threshold: number): boolean =>
  each.succeeded ||
  (each.onlyTheJudgeFailed &&
    each.verdict !== null &&
    each.verdict.passesAt(threshold));

const mostCommonOf = (values: readonly number[]): number | undefined => {
  const counts = new Map<number, number>();

  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }

  return firstOf(
    [...counts].sort((one, other) => other[1] - one[1] || one[0] - other[0]),
  )?.[0];
};

const isJudged = (each: Scored): each is Judged => each.verdict !== null;

export const passRuleOf = (
  scored: readonly EntryOutcome[],
  verdictAt: (position: number) => JudgeVerdict | null,
): PassRule | null => {
  const runs = scored.flatMap((entry): Scored[] =>
    entry.succeeded === null
      ? []
      : [
          {
            succeeded: entry.succeeded,
            onlyTheJudgeFailed: entry.reasons.every(
              (each) => each.code === 'judge-failed',
            ),
            verdict: verdictAt(entry.position),
          },
        ],
  );
  const judged = runs.filter(isJudged);
  const claims = mostCommonOf(judged.map((each) => each.verdict.claims.length));

  if (claims === undefined || claims === 0) {
    return null;
  }

  const matched = judged.filter(
    (each) => each.verdict.reference && each.verdict.claims.length === claims,
  );
  const passThreshold = thresholdOf(matched);

  return {
    claims,
    matchedRuns: matched.length,
    claimsMet: Array.from(
      { length: claims },
      (_, at) =>
        matched.filter(
          (each) =>
            itemAt(each.verdict.claimResults, at) ||
            each.verdict.inapplicable.includes(at),
        ).length,
    ),
    passThreshold,
    succeededAtThreshold:
      passThreshold === null
        ? null
        : runs.filter((each) => succeedsAt(each, passThreshold)).length,
  };
};
