import type { ConfigPrice } from '@replays/domain/services/comparable-sample';
import {
  calibrationJudgingsOf,
  judgingCost,
} from '@replays/domain/services/judging-price';
import type { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { Money, wholeCeilingOf } from '@replays/domain/value-objects/money.vo';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { plannedRunsCost } from '@replays/domain/value-objects/run-headroom';

// What a paused calibration did and has left, as a resume prices the rest.
export interface PausedCalibration {
  // Its runs, and the tasks they replay.
  readonly runs: number;
  readonly tasks: number;
  // The runs it replays again on resume, and those the judge already judged once.
  readonly runsLeft: number;
  readonly judgedRuns: number;
  // What its runs, and judging them, spent so far.
  readonly runsSpent: Money;
  readonly judgingSpent: Money;
  // The team judge it was started under.
  readonly judgedBy: string;
}

export const CALIBRATION_PAUSES = ['month', 'ceiling', 'unpriced'] as const;

// Why a paused calibration waits: the line's month lacks room for a sized ceiling, a written ceiling must be raised, or the rest cannot be priced yet.
export type CalibrationPause =
  | {
      readonly kind: 'month';
      readonly needed: Money;
      readonly left: Money;
    }
  | {
      readonly kind: 'ceiling';
      readonly raiseTo: Money;
      readonly ceiling: Money;
      readonly raise: CeilingRaise | null;
    }
  | { readonly kind: 'unpriced' };

// Every kind of pause is named in CALIBRATION_PAUSES.
CALIBRATION_PAUSES satisfies readonly CalibrationPause['kind'][];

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
  // The live config is the one it replays, scored as it was.
  readonly sameConfig: boolean;
  // The team's judge now, set or not; null when the team has none.
  readonly judge: string | null;
  // Whether that judge can judge now; judging held, the calibration waits.
  readonly judging: boolean;
  readonly threshold: Pick<
    ReplayThreshold,
    'ceiling' | 'ceilingSized' | 'raiseTo'
  > | null;
  readonly price: ConfigPrice | null;
  // What is left of the line's search month; null without a search policy.
  readonly monthLeft: Money | null;
  // A search measures the station now.
  readonly searching: boolean;
}

// What the rest of a paused calibration needs: the runs it replays again, and every judging it has not had yet.
const restOf = (
  paused: PausedCalibration,
  price: Extract<ConfigPrice, { readonly kind: 'priced' }>,
): { readonly runs: Money; readonly judging: Money } => {
  const runs = plannedRunsCost(price, paused.runsLeft).roundedUpToCent();
  const judging = price.judging?.sameCurrencyAs(runs)
    ? judgingCost(
        price.judging,
        calibrationJudgingsOf(paused.runs, paused.tasks) - paused.judgedRuns,
      )
    : Money.none(runs.currency);

  return { runs, judging };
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
  const total = wholeCeilingOf(
    paused.runsSpent.plus(paused.judgingSpent).plus(needed),
  );

  if (threshold.ceilingSized) {
    const left = terms.monthLeft;

    return left?.sameCurrencyAs(needed) && !needed.isWithin(left)
      ? { kind: 'paused', pause: { kind: 'month', needed, left } }
      : { kind: 'resumes', ceiling: total, judgingPart, needed };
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
