import type { ConfigPrice } from '@replays/domain/services/comparable-sample';
import {
  calibrationJudgingsOf,
  judgingCost,
} from '@replays/domain/services/judging-price';
import {
  type CalibrationMonthShare,
  calibrationMonthShareOf,
  calibrationShareCeilingOf,
  type SearchMonthLeft,
} from '@replays/domain/services/sized-ceilings';
import type { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { Money, wholeCeilingOf } from '@replays/domain/value-objects/money.vo';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { plannedRunsCost } from '@replays/domain/value-objects/run-headroom';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';

// What a paused calibration did and has left, as a resume prices the rest.
export interface PausedCalibration {
  // Its runs, and the tasks they replay.
  readonly runs: number;
  readonly tasks: number;
  // The runs it replays again on resume, and those the judge already judged once.
  readonly runsLeft: number;
  readonly judgedRuns: number;
  // The runs it keeps on resume whose cost is known; one its ceiling cancelled runs again.
  readonly measuredRuns: number;
  // What its runs, and judging them, spent so far.
  readonly runsSpent: Money;
  readonly judgingSpent: Money;
  // The team judge it was started under.
  readonly judgedBy: string;
}

export const CALIBRATION_PAUSES = [
  'month',
  'ceiling',
  'unpriced',
  'search',
] as const;

// Why a paused calibration waits: the line's month lacks room for a sized ceiling, a written ceiling must be raised, the rest cannot be priced yet, or its budget allows the rest and a search measures the station first.
export type CalibrationPause =
  | {
      readonly kind: 'month';
      readonly needed: Money;
      readonly left: Money;
      // The line's monthly_ceiling that holds the rest now: what the month committed and what the rest needs, rounded up.
      readonly raiseTo: Money;
      // The config pull request that raises a written monthly_ceiling, or writes a sized one, that high.
      readonly raise: CeilingRaise | null;
      // When the month renews; null when even a whole month cannot hold the rest.
      readonly renews: Date | null;
      // Whether the room returns with the verdicts of the second judgings under way, so no ceiling needs raising.
      readonly awaitsVerdicts: boolean;
    }
  | {
      readonly kind: 'ceiling';
      readonly raiseTo: Money;
      readonly ceiling: Money;
      readonly raise: CeilingRaise | null;
    }
  | { readonly kind: 'unpriced' }
  | { readonly kind: 'search' };

// Every kind of pause is named in CALIBRATION_PAUSES.
CALIBRATION_PAUSES satisfies readonly CalibrationPause['kind'][];

// The raise a paused calibration offers: its written ceiling's, or the line's monthly_ceiling's.
export const pauseRaiseOf = (pause: CalibrationPause): CeilingRaise | null =>
  pause.kind === 'month' || pause.kind === 'ceiling' ? pause.raise : null;

export type CalibrationResume =
  // The station's config or its scoring changed since it paused: its runs would mix with the new config's.
  | { readonly kind: 'stale' }
  // The team's judge changed since it paused: its verdicts would mix with the new judge's.
  | { readonly kind: 'judge-changed' }
  // Judging is held, the line has no replay_check, or a search measures the station first.
  | { readonly kind: 'waits' }
  | { readonly kind: 'paused'; readonly pause: CalibrationPause }
  | {
      readonly kind: 'resumes';
      readonly ceiling: Money;
      readonly judgingPart: Money;
      // What the rest costs beyond what it spent.
      readonly needed: Money;
    };

export interface ResumeTerms {
  readonly paused: PausedCalibration;
  // The live config is the one it replays.
  readonly sameConfig: boolean;
  // The live rubric version is the one its runs were judged by. It covers the team's judge, so under another judge, or none, it says nothing of the config.
  readonly sameRubric: boolean;
  // The team's judge now, set or not; null when the team has none.
  readonly judge: string | null;
  // Whether that judge can judge now; judging held, the calibration waits.
  readonly judging: boolean;
  readonly threshold: Pick<
    ReplayThreshold,
    'ceiling' | 'ceilingSized' | 'raiseTo'
  > | null;
  readonly price: ConfigPrice | null;
  // The line's search month and what is left of it; null without a search policy.
  readonly month: SearchMonthLeft | null;
  // The line's search policy, whose monthly_ceiling a pause on the month proposes to raise; null without one.
  readonly search: Pick<SearchPolicy, 'monthRaiseTo'> | null;
  // When the line's search month renews.
  readonly renews: Date | null;
  // A search measures the station now.
  readonly searching: boolean;
}

// A whole ceiling that holds the rest. Judging starts only below the ceiling, so one that the spending already meets is one more, as when an unpriced judge has runs left to judge.
const totalOf = (spent: Money, needed: Money): Money => {
  const total = wholeCeilingOf(spent.plus(needed));

  return spent.meets(total)
    ? wholeCeilingOf(Money.of(total.amount + 1, total.currency))
    : total;
};

// What the rest of a paused calibration needs: the runs it replays again, and every judging it has not had yet, as planned and as expected on average.
const restOf = (
  paused: PausedCalibration,
  price: Extract<ConfigPrice, { readonly kind: 'priced' }>,
): {
  readonly runs: Money;
  readonly judging: Money;
  readonly expectedJudging: Money;
} => {
  const planned = plannedRunsCost(price, paused.runsLeft);
  // The replay starts a run only while its ceiling holds one more at the mean of its own, so the rest is never priced below that mean.
  const own =
    paused.measuredRuns > 0
      ? paused.runsSpent.scaledUp(paused.runsLeft, paused.measuredRuns)
      : planned;
  const runs = (planned.isWithin(own) ? own : planned).roundedUpToCent();
  const sessions =
    calibrationJudgingsOf(paused.runs, paused.tasks) - paused.judgedRuns;
  const judgingAt = (perSession: Money | null | undefined): Money =>
    perSession?.sameCurrencyAs(runs)
      ? judgingCost(perSession, sessions)
      : Money.none(runs.currency);
  // Unpriced for the station, the judge is priced by what its sessions on this calibration cost, so the rest never resumes short of its judging.
  const ownSession =
    paused.judgedRuns > 0 && paused.judgingSpent.amount > 0
      ? paused.judgingSpent.scaledUp(1, paused.judgedRuns)
      : null;
  const session = price.judging?.sameCurrencyAs(runs)
    ? price.judging
    : ownSession;

  return {
    runs,
    judging: judgingAt(session),
    expectedJudging: judgingAt(
      price.judging?.sameCurrencyAs(runs)
        ? (price.judgingMean ?? price.judging)
        : ownSession,
    ),
  };
};

// A pause on the month names the monthly_ceiling that holds the rest now, and the renewal while a whole month holds it. One only second judgings cause proposes no raise.
const monthPauseOf = (
  month: Extract<CalibrationMonthShare, { readonly kind: 'over-month' }>,
  terms: Pick<ResumeTerms, 'month' | 'search' | 'renews'>,
): Extract<CalibrationPause, { readonly kind: 'month' }> => {
  const { needed, left, awaitsVerdicts } = month;
  const ceiling = terms.month?.ceiling ?? left;
  // A month spent past its ceiling has none left, so the raise covers what it committed, not just its ceiling.
  const committed =
    terms.month?.committed?.amount ?? ceiling.amount - left.amount;
  const raiseTo = Money.of(
    Math.ceil(Math.max(ceiling.amount, committed + needed.amount) - 1e-9),
    needed.currency,
  );

  return {
    kind: 'month',
    needed,
    left,
    raiseTo,
    raise: awaitsVerdicts
      ? null
      : (terms.search?.monthRaiseTo(raiseTo) ?? null),
    renews: needed.isWithin(ceiling) ? terms.renews : null,
    awaitsVerdicts,
  };
};

/**
 * Whether a paused calibration resumes now, and under what ceiling. It stays valid only while the station's config
 * and the team's judge are the ones it started under. A sized ceiling grows to what it spent and what the rest needs,
 * once the line's month holds the rest; a written one must be raised that high first. Either way the rest pays only
 * for the runs it replays again and the judging it has not had.
 */
export const calibrationResumeOf = (terms: ResumeTerms): CalibrationResume => {
  const { paused, threshold, price } = terms;

  if (!terms.sameConfig) {
    return { kind: 'stale' };
  }
  if (terms.judge !== null && terms.judge !== paused.judgedBy) {
    return { kind: 'judge-changed' };
  }
  if (terms.judge !== null && !terms.sameRubric) {
    return { kind: 'stale' };
  }
  if (!terms.judging || terms.searching || !threshold) {
    return { kind: 'waits' };
  }
  if (
    price?.kind !== 'priced' ||
    !price.perRun.sameCurrencyAs(paused.runsSpent) ||
    !threshold.ceiling.sameCurrencyAs(paused.runsSpent)
  ) {
    return { kind: 'paused', pause: { kind: 'unpriced' } };
  }

  const rest = restOf(paused, price);
  const needed = rest.runs.plus(rest.judging);
  const judgingPart = paused.judgingSpent.plus(rest.judging);
  const spentSoFar = paused.runsSpent.plus(paused.judgingSpent);
  const total = totalOf(spentSoFar, needed);

  if (threshold.ceilingSized) {
    // The month pays for judging, not runs: the rest takes up the share of it the month holds now, and waits for the renewal for the rest.
    const month = calibrationMonthShareOf(
      threshold,
      rest.judging.amount > 0
        ? { planned: rest.judging, expected: rest.expectedJudging }
        : null,
      Math.max(1, Math.ceil(paused.runsLeft / 2)),
      terms.month,
    );

    switch (month.kind) {
      case 'whole':
        return { kind: 'resumes', ceiling: total, judgingPart, needed };
      case 'over-month':
        return {
          kind: 'paused',
          pause: monthPauseOf(month, terms),
        };
      case 'part': {
        const part = calibrationShareCeilingOf(
          {
            total: spentSoFar,
            judging: paused.judgingSpent,
          },
          rest,
          month.share,
        );

        return {
          kind: 'resumes',
          ...part,
          // What the share takes up beyond what it spent.
          needed: Money.of(
            Math.max(0, part.ceiling.amount - spentSoFar.amount),
            part.ceiling.currency,
          ),
        };
      }
    }
  }

  return total.isWithin(threshold.ceiling)
    ? { kind: 'resumes', ceiling: threshold.ceiling, judgingPart, needed }
    : {
        kind: 'paused',
        pause: {
          kind: 'ceiling',
          raiseTo: total,
          ceiling: threshold.ceiling,
          raise: threshold.raiseTo(total),
        },
      };
};

// What a paused calibration waits for: its budget, also while a search measures the station, else that search; null when neither holds it back.
export const calibrationPauseOf = (
  terms: ResumeTerms,
): CalibrationPause | null => {
  const resume = calibrationResumeOf({ ...terms, searching: false });

  if (resume.kind === 'paused') {
    return resume.pause;
  }

  return resume.kind === 'resumes' && terms.searching
    ? { kind: 'search' }
    : null;
};
