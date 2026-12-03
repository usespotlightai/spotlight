import type { LiveSpendPort } from '@replays/application/ports/live-spend.port';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { SearchJudgeSpendRepository } from '@replays/domain/repositories/search-judge-spend.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  type MonthCeilings,
  monthCeilingsOf,
  type MonthSpending,
  type MonthTally,
  monthTallyOf,
} from '@replays/domain/services/search-month';
import { monthStartOf } from '@replays/domain/services/search-schedule';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { SIZED_SEARCH_MONTH } from '@shared-kernel/domain/sized-search-month';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SearchMonth {
  readonly ceilings: MonthCeilings;
  readonly spending: MonthSpending;
  readonly tally: MonthTally;
}

// What a line may spend on searches and canaries this month, and what it committed so far.
export class SearchMonths {
  constructor(
    private readonly searches: SearchRepository,
    private readonly judged: SearchJudgeSpendRepository,
    private readonly canaries: CanaryRepository,
    private readonly liveSpend: LiveSpendPort,
  ) {}

  async of(
    lineId: LineId,
    policy: SearchPolicy,
    at: Date,
  ): Promise<SearchMonth> {
    const ceilings = await this.ceilingsOf(lineId, policy, at);
    const spending = await this.spendingOf(lineId, at, policy.currency);

    return {
      ceilings,
      spending,
      tally: monthTallyOf(spending, policy.currency),
    };
  }

  private async ceilingsOf(
    lineId: LineId,
    policy: SearchPolicy,
    at: Date,
  ): Promise<MonthCeilings> {
    const liveSpend = policy.monthlyCeiling
      ? Money.none(policy.currency)
      : await this.liveSpend.of(
          lineId,
          new Date(at.getTime() - SIZED_SEARCH_MONTH.overDays * DAY_MS),
          at,
          policy.currency,
        );

    return monthCeilingsOf(policy, liveSpend);
  }

  private async spendingOf(
    lineId: LineId,
    at: Date,
    currency: string,
  ): Promise<MonthSpending> {
    const month = monthStartOf(at);
    const searches = await this.searches.ofLineStartedSince(lineId, month);
    const judged = new Map<string, Money>();

    for (const each of await this.judged.ofSearches(
      searches.map((search) => search.id),
    )) {
      if (each.spent.currency === currency) {
        const key = each.searchId.value;

        judged.set(
          key,
          (judged.get(key) ?? Money.none(currency)).plus(each.spent),
        );
      }
    }

    const canaryExtra = (await this.canaries.ofLineStartedSince(lineId, month))
      .filter((each) => each.plan.currency === currency)
      .reduce(
        (sum, each) =>
          sum.plus(
            Money.of(Math.max(0, each.reading?.extraCost ?? 0), currency),
          ),
        Money.none(currency),
      );

    return { searches, judged, canaryExtra };
  }
}
