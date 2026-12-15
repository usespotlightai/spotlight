import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import { monthStartOf } from '@replays/domain/services/search-schedule';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';

export const JUDGE_BUDGET_WAITS = ['proposal', 'judged-twice'] as const;

// What the line's monthly search ceiling holds back: proving a judge proposal, or judging the station's newest reading twice.
export type JudgeBudgetWaitKind = (typeof JUDGE_BUDGET_WAITS)[number];

// Judging at a station that waits on the line's monthly search ceiling: what it would cost, what the month committed, and the ceiling it would pass.
export class JudgeBudgetWait {
  private constructor(
    readonly station: ReplayedStation,
    readonly kind: JudgeBudgetWaitKind,
    readonly estimate: Money,
    readonly committed: Money,
    readonly ceiling: Money,
    // True when Spotlight sizes the month from live spend, so the line writes no monthly_ceiling yet.
    readonly sized: boolean,
    readonly at: Date,
  ) {}

  static of(input: {
    station: ReplayedStation;
    kind: JudgeBudgetWaitKind;
    estimate: Money;
    committed: Money;
    ceiling: Money;
    sized: boolean;
    at: Date;
  }): JudgeBudgetWait {
    return new JudgeBudgetWait(
      input.station,
      input.kind,
      input.estimate,
      input.committed,
      input.ceiling,
      input.sized,
      input.at,
    );
  }

  // The monthly ceiling that lets it go ahead on top of what the month committed.
  get needed(): Money {
    return this.committed.plus(this.estimate);
  }

  // Still waiting under the line's policy now: searches on, the same month, and no monthly_ceiling written since that pays for it.
  holdsUnder(policy: SearchPolicy | null, now: Date): boolean {
    return (
      policy?.enabled === true &&
      monthStartOf(this.at).getTime() === monthStartOf(now).getTime() &&
      !(policy.monthlyCeiling && this.needed.isWithin(policy.monthlyCeiling))
    );
  }

  // A station records one wait: the one that needs the higher ceiling, so raising to it lets both go ahead.
  static furthest(waits: readonly JudgeBudgetWait[]): JudgeBudgetWait | null {
    return waits.reduce<JudgeBudgetWait | null>(
      (furthest, each) =>
        furthest && each.needed.isWithin(furthest.needed) ? furthest : each,
      null,
    );
  }
}
