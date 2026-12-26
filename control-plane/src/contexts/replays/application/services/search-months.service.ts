import type { LiveSpendPort } from '@replays/application/ports/live-spend.port';
import { LineSearchBudget } from '@replays/domain/aggregates/line-search-budget.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { ChangeJudgingRepository } from '@replays/domain/repositories/change-judging.repository';
import type {
  JudgeProposalRepository,
  JudgeProposalSpendRepository,
} from '@replays/domain/repositories/judge-proposal.repository';
import type { LineSearchBudgetRepository } from '@replays/domain/repositories/line-search-budget.repository';
import type { ReplayJudgeSpendRepository } from '@replays/domain/repositories/replay-judge-spend.repository';
import type { SearchJudgeSpendRepository } from '@replays/domain/repositories/search-judge-spend.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { MARKS_AWAITED_FOR_MS } from '@replays/domain/services/judge-marks';
import {
  heldUntilEnded,
  type MonthCeilings,
  monthCeilingsOf,
  type MonthSpending,
  monthSpendingOf,
  type MonthTally,
  monthTallyOf,
  type SecondJudgingAwaited,
  withoutSecondJudgings,
} from '@replays/domain/services/search-month';
import { monthStartOf } from '@replays/domain/services/search-schedule';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { SIZED_SEARCH_MONTH } from '@replays/domain/value-objects/sized-search-month';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SearchMonth {
  readonly ceilings: MonthCeilings;
  readonly tally: MonthTally;
  // The tally once the second judgings under way have their verdicts.
  readonly onceJudged: MonthTally;
}

interface LineOfMonth {
  readonly lineId: LineId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
}

// What a line may spend on searches and canaries this month, and what it committed so far, judging its stations' calibrations outside a search included.
export class SearchMonths {
  constructor(
    private readonly searches: SearchRepository,
    private readonly judged: SearchJudgeSpendRepository,
    private readonly canaries: CanaryRepository,
    private readonly liveSpend: LiveSpendPort,
    private readonly proposals: JudgeProposalRepository,
    private readonly proposalSpends: JudgeProposalSpendRepository,
    private readonly replaySpends: ReplayJudgeSpendRepository,
    private readonly budgets: Pick<LineSearchBudgetRepository, 'of' | 'opened'>,
    private readonly judgings: Pick<
      ChangeJudgingRepository,
      'secondJudgingsOut'
    >,
  ) {}

  // A search admitted but not started yet holds its ceiling here too, as when the next one is admitted.
  async of(
    lineId: LineId,
    policy: SearchPolicy,
    at: Date,
  ): Promise<SearchMonth> {
    const ceilings = await this.ceilingsOf(lineId, policy, at);
    const spending = await this.spendingOf(lineId, at, policy.currency);
    const budget = await this.budgets.of(lineId, monthStartOf(at));

    return this.monthOf(ceilings, budget, spending, at);
  }

  // What the month gets back at most when a search of the line ends.
  async heldUntilEnded(
    lineId: LineId,
    searchId: SearchId,
    currency: string,
    at: Date,
  ): Promise<Money> {
    return heldUntilEnded(
      await this.spendingOf(lineId, at, currency),
      searchId,
      currency,
    );
  }

  // The line's month, its budget row locked until the transaction this runs in ends. A search takes this lock when it is admitted, and a canary, a judge proposal and the second judgings it asks for when they are saved, so none of these commits on a month another has just used. Starting or resuming a calibration, the second round it asks for by itself, and recording what judging cost, do not take it: those may still change the month meanwhile.
  async opened(
    line: LineOfMonth,
    currency: string,
    at: Date,
  ): Promise<{
    readonly budget: LineSearchBudget;
    readonly spending: MonthSpending;
  }> {
    const budget = await this.budgets.opened(
      LineSearchBudget.open({
        lineId: line.lineId,
        workspaceId: line.workspaceId,
        teamId: line.teamId,
        at,
      }),
    );

    return {
      budget,
      spending: await this.spendingOf(line.lineId, at, currency),
    };
  }

  // The month under that lock. Its ceilings are read before.
  async locked(
    line: LineOfMonth,
    ceilings: MonthCeilings,
    at: Date,
  ): Promise<SearchMonth> {
    const { budget, spending } = await this.opened(
      line,
      ceilings.search.currency,
      at,
    );

    return this.monthOf(ceilings, budget, spending, at);
  }

  private monthOf(
    ceilings: MonthCeilings,
    budget: LineSearchBudget | null,
    spending: MonthSpending,
    at: Date,
  ): SearchMonth {
    const { currency } = ceilings.search;
    const tallyOf = (committed: MonthSpending): MonthTally =>
      budget
        ? budget.committedAt(committed, at, currency)
        : monthTallyOf(committed, currency);

    return {
      ceilings,
      tally: tallyOf(spending),
      onceJudged: tallyOf(withoutSecondJudgings(spending)),
    };
  }

  // Sizing reads the line's live spend, so callers that lock the month read it first.
  async ceilingsOf(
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

  async spendingOf(
    lineId: LineId,
    at: Date,
    currency: string,
  ): Promise<MonthSpending> {
    const month = monthStartOf(at);
    const searches = await this.searches.ofLineStartedSince(lineId, month);
    const proposals = await this.proposals.ofLineStartedSince(lineId, month);
    const proposalSpends = await this.proposalSpends.ofProposals(
      proposals.map((each) => each.id),
    );

    return monthSpendingOf({
      searches,
      judgeSpends: await this.judged.ofSearches(
        searches.map((each) => each.id),
      ),
      canaries: await this.canaries.ofLineStartedSince(lineId, month),
      replayJudgeSpends: await this.replaySpends.ofLineCalibrationsSince(
        lineId,
        month,
      ),
      proposals: proposals.map((each) => ({
        proving: each.isProving,
        estimate: each.estimate,
        spent: proposalSpends
          .filter(
            (spend) =>
              spend.proposalId.equals(each.id) &&
              spend.spent.currency === each.estimate.currency,
          )
          .reduce(
            (sum, spend) => sum.plus(spend.spent),
            Money.none(each.estimate.currency),
          ),
      })),
      secondJudgingsOut: await this.secondJudgingsOut(lineId, at),
      currency,
    });
  }

  // The second judgings asked for within the time their verdicts are awaited, with the search that replayed each run.
  private async secondJudgingsOut(
    lineId: LineId,
    at: Date,
  ): Promise<readonly SecondJudgingAwaited[]> {
    const out = await this.judgings.secondJudgingsOut(
      lineId,
      new Date(at.getTime() - MARKS_AWAITED_FOR_MS),
    );
    const searches = new Map<string, Search | null>();

    for (const { searchId } of out) {
      if (searchId && !searches.has(searchId.value)) {
        searches.set(searchId.value, await this.searches.find(searchId));
      }
    }

    return out.map(({ searchId }) => ({
      search: (searchId && searches.get(searchId.value)) ?? null,
    }));
  }
}
