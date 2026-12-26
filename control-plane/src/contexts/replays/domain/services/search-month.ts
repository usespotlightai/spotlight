import type { Canary } from '@replays/domain/aggregates/canary.aggregate';
import type { ReplayJudgeSpend } from '@replays/domain/repositories/replay-judge-spend.repository';
import type { SearchJudgeSpend } from '@replays/domain/repositories/search-judge-spend.repository';
import { marksEstimateOf } from '@replays/domain/services/judge-marks';
import { canaryMonthCeilingOf } from '@replays/domain/services/sized-ceilings';
import type { CanaryMonth } from '@replays/domain/value-objects/canary-month';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { SIZED_SEARCH_MONTH } from '@replays/domain/value-objects/sized-search-month';

// Replay searches spend from the line's monthly search ceiling; a change proposed for a canary, and what the line's canaries cost over live, from its canary ceiling.
export type SpendPool = 'search' | 'canary';

// A quiet station's search its seed sent on to a canary spends as the replay search it started as.
export const poolOf = (
  aim: { readonly setOutToProveByReplay: boolean } | null | undefined,
): SpendPool => (aim && !aim.setOutToProveByReplay ? 'canary' : 'search');

// The share of the month's search ceiling that, once committed, warns the team.
const NEARLY_SPENT = 0.8;

export interface MonthCeilings {
  readonly search: Money;
  readonly canary: Money;
  // Whether the line writes its canary month, or Spotlight sizes it within the search month.
  readonly canaryMonth: CanaryMonth['kind'];
  // What the line's task runs cost over the sizing window, when the search ceiling was sized from it.
  readonly sizedFrom: Money | null;
}

export const sizedSearchCeiling = (liveSpend: Money): Money => {
  const { share, least, most } = SIZED_SEARCH_MONTH;

  return Money.of(
    Math.round(Math.min(most, Math.max(least, liveSpend.amount * share))),
    liveSpend.currency,
  );
};

const searchMonthOf = (policy: SearchPolicy, liveSpend: Money): Money =>
  policy.monthlyCeiling ?? sizedSearchCeiling(liveSpend);

export const monthCeilingsOf = (
  policy: SearchPolicy,
  liveSpend: Money,
): MonthCeilings => ({
  search: searchMonthOf(policy, liveSpend),
  canary: canaryMonthCeilingOf(
    policy.canaryMonth,
    searchMonthOf(policy, liveSpend),
  ),
  canaryMonth: policy.canaryMonth.kind,
  sizedFrom: policy.monthlyCeiling ? null : liveSpend,
});

export interface SpendingSearch {
  readonly id: SearchId;
  readonly holdsStation: boolean;
  // A search waiting for gate tasks commits what it spent and what it keeps for their replays.
  readonly held?: Money;
  readonly spent: Money;
  // The part of the ceiling kept for judging its runs (R10-21); none before it was kept.
  readonly budget: { readonly ceiling: Money; readonly judgingPart?: Money };
  readonly spendPool: SpendPool;
}

export interface MonthSpending {
  // The searches the line started this month.
  readonly searches: readonly SpendingSearch[];
  // What judging the runs of each search cost, by search id.
  readonly judged: ReadonlyMap<string, Money>;
  // What the variant arms of the canaries the line started this month cost over live.
  readonly canaryExtra: Money;
  // What judging the line's judge proposals of this month cost, or holds while one proves.
  readonly judgeProposals: Money;
  // What judging its stations' replays outside a search cost this month, as far as monthJudgingOf counts it: calibrations (DOP-77), and the runs of a check's baseline judged a second time.
  readonly replayJudging: Money;
  // What judging the runs of its stations' replays a second time holds while the verdicts are out, on top of what it spent.
  readonly secondJudgings: Money;
}

// A judge proposal that proves its claims holds its estimate until it spends past it; a concluded one counts what it cost.
export interface SpendingProposal {
  readonly proving: boolean;
  readonly estimate: Money;
  readonly spent: Money;
}

const proposalCommitment = (proposal: SpendingProposal): Money =>
  proposal.proving && proposal.spent.isWithin(proposal.estimate)
    ? proposal.estimate
    : proposal.spent;

// A run judged a second time whose verdict is out, with the search that replayed it, if one did.
export interface SecondJudgingAwaited {
  readonly search: Pick<SpendingSearch, 'holdsStation'> | null;
}

// A search holding its station pays for them from the ceiling it holds, as committedBy counts it.
const isPaidByItsSearch = ({ search }: SecondJudgingAwaited): boolean =>
  search?.holdsStation === true;

export type MonthTally = Readonly<Record<SpendPool, Money>>;

const inCurrency = (spends: readonly Money[], currency: string): Money =>
  spends
    .filter((each) => each.currency === currency)
    .reduce((sum, each) => sum.plus(each), Money.none(currency));

// A running canary holds its ceiling until its extra spend passes it, as a running search does; an ended one counts what it cost.
const canaryCommitment = (canary: Canary): number => {
  const extra = Math.max(0, canary.reading?.extraCost ?? 0);

  return canary.isRunning ? Math.max(canary.plan.ceiling, extra) : extra;
};

// The month of a line from its searches, what judging their runs cost, its canaries, its judge proposals and judging its replays outside a search, in the line's currency.
export const monthSpendingOf = (input: {
  readonly searches: readonly SpendingSearch[];
  readonly judgeSpends: readonly SearchJudgeSpend[];
  readonly canaries: readonly Canary[];
  readonly proposals?: readonly SpendingProposal[];
  readonly replayJudgeSpends?: readonly ReplayJudgeSpend[];
  // The second judgings whose verdicts are out.
  readonly secondJudgingsOut?: readonly SecondJudgingAwaited[];
  readonly currency: string;
}): MonthSpending => {
  const { currency } = input;
  const judged = new Map<string, Money>();

  for (const each of input.judgeSpends) {
    if (each.spent.currency === currency) {
      const key = each.searchId.value;

      judged.set(
        key,
        (judged.get(key) ?? Money.none(currency)).plus(each.spent),
      );
    }
  }

  return {
    searches: input.searches,
    judged,
    canaryExtra: input.canaries
      .filter((each) => each.plan.currency === currency)
      .reduce(
        (sum, each) => sum.plus(Money.of(canaryCommitment(each), currency)),
        Money.none(currency),
      ),
    judgeProposals: inCurrency(
      (input.proposals ?? []).map(proposalCommitment),
      currency,
    ),
    replayJudging: inCurrency(
      (input.replayJudgeSpends ?? []).map((each) => each.spent),
      currency,
    ),
    secondJudgings: marksEstimateOf(
      (input.secondJudgingsOut ?? []).filter((each) => !isPaidByItsSearch(each))
        .length,
      currency,
    ),
  };
};

// What a search spent, holds for its gate and cost to judge.
const spentBy = (search: SpendingSearch, judged: Money | null): Money => {
  const own = search.held ? search.spent.plus(search.held) : search.spent;

  return judged?.sameCurrencyAs(own) === true ? own.plus(judged) : own;
};

// A search holding its station holds its whole ceiling, which pays for its runs and judging them (R10-21), until it spends past it; judging past what the ceiling kept for it adds on. Otherwise it counts what it spent, held and judged.
const committedBy = (search: SpendingSearch, judged: Money | null): Money => {
  const { ceiling } = search.budget;
  const kept = search.budget.judgingPart ?? Money.none(ceiling.currency);
  const judging =
    judged?.sameCurrencyAs(ceiling) === true
      ? judged
      : Money.none(ceiling.currency);
  const committed = spentBy(search, judging);

  if (!search.holdsStation) {
    return committed;
  }

  // Runs past their part leave the part kept for judging held: judging them is still to come.
  const whole = kept
    .leftUnder(ceiling)
    .plus(judging.isWithin(kept) ? kept : judging);

  return committed.sameCurrencyAs(whole) && !committed.isWithin(whole)
    ? committed
    : whole;
};

export const monthTallyOf = (
  spending: MonthSpending,
  currency: string,
): MonthTally => {
  const of = (pool: SpendPool): Money =>
    inCurrency(
      spending.searches
        .filter((each) => each.spendPool === pool)
        .map((each) =>
          committedBy(each, spending.judged.get(each.id.value) ?? null),
        ),
      currency,
    );

  return {
    search: of('search').plus(
      inCurrency(
        [
          spending.judgeProposals,
          spending.replayJudging,
          spending.secondJudgings,
        ],
        currency,
      ),
    ),
    canary: of('canary').plus(inCurrency([spending.canaryExtra], currency)),
  };
};

// What the month gets back at most when this search ends: nothing of one it does not count, as one that started in an earlier month or spends another currency.
export const heldUntilEnded = (
  spending: MonthSpending,
  searchId: SearchId,
  currency: string,
): Money => {
  const search = spending.searches.find((each) => each.id.equals(searchId));

  if (!search) {
    return Money.none(currency);
  }

  const judged = spending.judged.get(searchId.value) ?? null;
  const committed = committedBy(search, judged);
  const spent = spentBy(search, judged);

  if (committed.currency !== currency) {
    return Money.none(currency);
  }

  return spent.sameCurrencyAs(committed)
    ? spent.leftUnder(committed)
    : committed;
};

// The month without what second judgings hold: that room comes back within days, not with the next month.
export const withoutSecondJudgings = (
  spending: MonthSpending,
): MonthSpending => ({
  ...spending,
  secondJudgings: Money.none(spending.secondJudgings.currency),
});

export const fitsMonth = (
  ceilings: MonthCeilings,
  tally: MonthTally,
  pool: SpendPool,
  planned: Money,
): boolean => tally[pool].plus(planned).isWithin(ceilings[pool]);

export const nearlySpent = (
  ceilings: MonthCeilings,
  tally: MonthTally,
): boolean => tally.search.amount >= ceilings.search.amount * NEARLY_SPENT;
