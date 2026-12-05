import {
  type AddedMarks,
  type ClaimSetChange,
  passesWith,
} from '@replays/domain/services/rejudged-calibration';
import type { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import type { ProposalMarkIndex } from '@replays/domain/value-objects/judging-attempt';
import { itemAt } from '@shared-kernel/domain/item-at';

// A run the judge judged twice, with the same claims.
export interface JudgedTwice {
  readonly position: number;
  readonly first: JudgeVerdict;
  readonly second: JudgeVerdict;
}

export interface SelfAgreement {
  readonly compared: number;
  readonly agreed: number;
}

/**
 * How often the judge gives the same verdict twice for the same run, with the
 * station's claims and with the changed ones, on the same runs; and on how many
 * of them the rewritten claims changed their result, before and after.
 */
export interface SelfAgreementReading {
  readonly before: SelfAgreement;
  readonly after: SelfAgreement;
  readonly flips: { readonly before: number; readonly after: number };
}

const LEEWAY = 1e-9;

export const agreementOf = (agreement: SelfAgreement): number | null =>
  agreement.compared > 0 ? agreement.agreed / agreement.compared : null;

export const judgedTwiceOf = (
  entries: readonly {
    readonly position: number;
    readonly judging: { readonly verdict: JudgeVerdict | null } | null;
    readonly secondJudging: { readonly verdict: JudgeVerdict | null } | null;
  }[],
): readonly JudgedTwice[] =>
  entries.flatMap((each) => {
    const first = each.judging?.verdict;
    const second = each.secondJudging?.verdict;

    return first &&
      second &&
      first.claims.length === second.claims.length &&
      first.claims.every((claim, at) => claim === second.claims[at])
      ? [{ position: each.position, first, second }]
      : [];
  });

const claimFlipped = (
  first: {
    readonly results: readonly boolean[];
    readonly inapplicable: readonly number[];
  },
  second: {
    readonly results: readonly boolean[];
    readonly inapplicable: readonly number[];
  },
  at: number,
): boolean =>
  itemAt(first.results, at) !== itemAt(second.results, at) ||
  first.inapplicable.includes(at) !== second.inapplicable.includes(at);

const flipsOf = (
  pair: JudgedTwice,
  marks: readonly [AddedMarks, AddedMarks] | null,
  change: ClaimSetChange,
): { readonly before: number; readonly after: number } => {
  const tightened = change.tightened ?? [];
  const before = tightened.filter(({ claim }) => {
    const at = pair.first.claims.indexOf(claim);

    return (
      at >= 0 &&
      claimFlipped(
        {
          results: pair.first.claimResults,
          inapplicable: pair.first.inapplicable,
        },
        {
          results: pair.second.claimResults,
          inapplicable: pair.second.inapplicable,
        },
        at,
      )
    );
  }).length;
  const after = marks
    ? tightened.filter(({ rewrite }) => {
        const at = change.added.indexOf(rewrite);

        return at >= 0 && claimFlipped(marks[0], marks[1], at);
      }).length
    : 0;

  return { before, after };
};

/**
 * Reads the judge's agreement with itself with the changed claims: each of the
 * two verdicts of a run takes its own marks of the added and rewritten claims.
 * Where those claims were not marked twice, the run is left out of both readings.
 */
export const selfAgreementWith = (
  pairs: readonly JudgedTwice[],
  change: ClaimSetChange,
  marksAt: (
    position: number,
    mark: ProposalMarkIndex,
  ) => AddedMarks | null | undefined,
): SelfAgreementReading => {
  const marked = change.added.length > 0 || change.onMarkedRuns === true;
  let compared = 0;
  let agreedBefore = 0;
  let agreedAfter = 0;
  let flippedBefore = 0;
  let flippedAfter = 0;

  for (const pair of pairs) {
    const first = marksAt(pair.position, 0);
    const second = marksAt(pair.position, 1);

    if (marked && (!first || !second)) {
      continue;
    }

    const marks = first && second ? ([first, second] as const) : null;
    const flips = flipsOf(pair, marks, change);

    compared += 1;
    agreedBefore += pair.first.passes === pair.second.passes ? 1 : 0;
    agreedAfter +=
      passesWith(pair.first, change, first ?? null) ===
      passesWith(pair.second, change, second ?? null)
        ? 1
        : 0;
    flippedBefore += flips.before;
    flippedAfter += flips.after;
  }

  return {
    before: { compared, agreed: agreedBefore },
    after: { compared, agreed: agreedAfter },
    flips: { before: flippedBefore, after: flippedAfter },
  };
};

const atLeast = (before: SelfAgreement, after: SelfAgreement): boolean => {
  const was = agreementOf(before);
  const is = agreementOf(after);

  return was === null || (is !== null && is + LEEWAY >= was);
};

/** The judge agrees with itself no less often with the change. */
export const agreesNoLess = (reading: SelfAgreementReading): boolean =>
  atLeast(reading.before, reading.after);

/** The rewritten claims change their result on fewer runs, and the judge agrees with itself no less often. */
export const steadier = (reading: SelfAgreementReading): boolean =>
  reading.flips.after < reading.flips.before && agreesNoLess(reading);

/** Steadier, and the judge gives the same verdict twice more often than before. */
export const raisesSelfAgreement = (reading: SelfAgreementReading): boolean => {
  const was = agreementOf(reading.before);
  const is = agreementOf(reading.after);

  return steadier(reading) && was !== null && is !== null && is > was + LEEWAY;
};

/** Agreement read on the later runs is no lower than on the earlier ones. */
export const agreementNoWorse = (
  before: SelfAgreementReading,
  after: SelfAgreementReading,
): boolean => atLeast(before.after, after.after);
