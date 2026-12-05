import { itemAt } from '@shared-kernel/domain/item-at';

export const ALL_CLAIMS = 1;

const LEEWAY = 1e-9;

export const isPassThreshold = (value: number): boolean =>
  Number.isFinite(value) && value > 0 && value <= 1;

export const claimShareOf = (claimResults: readonly boolean[]): number =>
  claimResults.length === 0
    ? 0
    : claimResults.filter(Boolean).length / claimResults.length;

export const passesAt = (share: number, passThreshold: number): boolean =>
  share + LEEWAY >= passThreshold;

export const claimsPass = (
  claimResults: readonly boolean[],
  passThreshold: number,
): boolean =>
  claimResults.length > 0 &&
  passesAt(claimShareOf(claimResults), passThreshold);

/** A judge's marks of claims, by position: those that do not apply neither pass nor fail. */
export interface ClaimMarks {
  readonly results: readonly boolean[];
  readonly inapplicable: readonly number[];
  readonly mustHold: readonly number[];
}

const applies = (marks: ClaimMarks, at: number): boolean =>
  !marks.inapplicable.includes(at);

/** The must-hold claims that apply and were not met, by position. */
export const failedMustHoldOf = (marks: ClaimMarks): readonly number[] =>
  marks.mustHold.filter(
    (at) => applies(marks, at) && itemAt(marks.results, at) === false,
  );

/** The results of the claims that apply and need not hold, which the pass threshold is read on. */
export const thresholdResultsOf = (marks: ClaimMarks): readonly boolean[] =>
  marks.results.filter(
    (_, at) => applies(marks, at) && !marks.mustHold.includes(at),
  );

/**
 * Whether marked claims pass: every must-hold claim that applies is met, and
 * the other claims that apply reach the pass threshold. Where none of them
 * applies, the must-hold claims decide alone.
 */
export const claimsHold = (
  marks: ClaimMarks,
  passThreshold: number,
): boolean => {
  const others = thresholdResultsOf(marks);

  return (
    failedMustHoldOf(marks).length === 0 &&
    (others.length === 0 || claimsPass(others, passThreshold))
  );
};

/** Whether must-hold claims name claims of the judge, each once. */
export const isMustHoldAmong = (
  claims: readonly string[],
  mustHold: readonly string[],
): boolean =>
  mustHold.every((each) => claims.includes(each)) &&
  new Set(mustHold).size === mustHold.length;

/** Must-hold claims in the order of the claims, so the same judge reads the same however they were listed. */
export const inClaimOrder = (
  claims: readonly string[],
  mustHold: readonly string[],
): readonly string[] => claims.filter((each) => mustHold.includes(each));

/** The positions of the must-hold claims among claims; a claim worded twice is must-hold at both. */
export const mustHoldAt = (
  claims: readonly string[],
  mustHold: readonly string[],
): readonly number[] =>
  claims.flatMap((claim, at) => (mustHold.includes(claim) ? [at] : []));

/** The results of the claims that apply; a claim that does not apply neither passes nor fails. */
export const applicableResultsOf = (
  claimResults: readonly boolean[],
  inapplicable: readonly number[],
): boolean[] => claimResults.filter((_, at) => !inapplicable.includes(at));
