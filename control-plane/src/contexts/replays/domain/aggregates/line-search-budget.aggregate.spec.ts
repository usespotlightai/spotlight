import {
  ADMISSION_LEASE_MS,
  LineSearchBudget,
} from '@replays/domain/aggregates/line-search-budget.aggregate';
import { SearchMonthNearlySpent } from '@replays/domain/events/search-month-nearly-spent.event';
import { MonthlyCeilingReachedError } from '@replays/domain/exceptions/monthly-ceiling-reached.error';
import { later, NOW, STATION } from '@replays/domain/replays.fake-spec';
import {
  monthCeilingsOf,
  type MonthSpending,
  type SpendPool,
} from '@replays/domain/services/search-month';
import { monthStartOf } from '@replays/domain/services/search-schedule';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

const POLICY_INPUT = {
  enabled: true,
  monthlyCeiling: 10,
  canaryMonthlyCeiling: 20,
  currency: 'USD',
  ceiling: 10,
  periodMilliseconds: 1_000,
  onAlert: true,
  cooldownMilliseconds: 1_000,
  agent: null,
  iterations: 2,
  repeats: null,
  objective: null,
  requestsPerDay: 3,
};

const POLICY = SearchPolicy.of(POLICY_INPUT);

const opened = () =>
  LineSearchBudget.open({
    lineId: STATION.lineId,
    workspaceId: STATION.workspaceId,
    teamId: STATION.teamId,
    at: NOW,
  });

const CEILINGS = monthCeilingsOf(POLICY, Money.none('USD'));

const NOTHING_SPENT: MonthSpending = {
  searches: [],
  judged: new Map(),
  canaryExtra: Money.none('USD'),
  judgeProposals: Money.none('USD'),
  calibrationJudging: Money.none('USD'),
  secondJudgings: Money.none('USD'),
};

const admission = (
  id: string,
  admittedAt: Date,
  pool: SpendPool = 'search',
  ceiling = 10,
) => ({
  searchId: SearchId.of(id),
  ceiling: Money.of(ceiling, 'USD'),
  pool,
  admittedAt,
});

describe('LineSearchBudget', () => {
  it('counts an admission whose search has not started yet while its lease runs', () => {
    const admitted = opened().admit(
      admission('search_a', NOW),
      STATION.stationId,
      CEILINGS,
      NOTHING_SPENT,
    );

    expect(() =>
      admitted.admit(
        admission('search_b', later(ADMISSION_LEASE_MS - 1)),
        STATION.stationId,
        CEILINGS,
        NOTHING_SPENT,
      ),
    ).toThrow(MonthlyCeilingReachedError);
  });

  it('refuses with the search’s own ceiling, not the line’s search setting (R11-P3-28)', () => {
    let refused: unknown = null;

    try {
      opened().admit(
        admission('search_a', NOW, 'search', 9.5),
        STATION.stationId,
        monthCeilingsOf(
          SearchPolicy.of({ ...POLICY_INPUT, monthlyCeiling: 9 }),
          Money.none('USD'),
        ),
        NOTHING_SPENT,
      );
    } catch (error) {
      refused = error;
    }

    expect(refused).toBeInstanceOf(MonthlyCeilingReachedError);
    expect(
      refused instanceof MonthlyCeilingReachedError && refused.planned,
    ).toEqual(Money.of(9.5, 'USD'));
  });

  it('drops an admission whose search never started once its lease ends', () => {
    const admitted = opened()
      .admit(
        admission('search_a', NOW),
        STATION.stationId,
        CEILINGS,
        NOTHING_SPENT,
      )
      .admit(
        admission('search_b', later(ADMISSION_LEASE_MS)),
        STATION.stationId,
        CEILINGS,
        NOTHING_SPENT,
      );

    expect(admitted.admits(SearchId.of('search_a'))).toBe(false);
    expect(admitted.admits(SearchId.of('search_b'))).toBe(true);
  });

  it('admits a canary proposal from the canary ceiling when the search ceiling is spent', () => {
    const admitted = opened()
      .admit(
        admission('search_a', NOW),
        STATION.stationId,
        CEILINGS,
        NOTHING_SPENT,
      )
      .admit(
        admission('canary_a', NOW, 'canary'),
        STATION.stationId,
        CEILINGS,
        NOTHING_SPENT,
      );

    expect(admitted.admits(SearchId.of('canary_a'))).toBe(true);
    expect(() =>
      admitted.admit(
        admission('canary_b', NOW, 'canary', 15),
        STATION.stationId,
        CEILINGS,
        NOTHING_SPENT,
      ),
    ).toThrow(MonthlyCeilingReachedError);
  });

  it('counts judging spent by started searches against the month', () => {
    const started = {
      id: SearchId.of('search_a'),
      holdsStation: false,
      spent: Money.of(2, 'USD'),
      budget: { ceiling: Money.of(10, 'USD') },
      spendPool: 'search' as const,
    };
    const ceilings = monthCeilingsOf(
      SearchPolicy.of({ ...POLICY_INPUT, monthlyCeiling: 20 }),
      Money.none('USD'),
    );

    expect(() =>
      opened().admit(admission('search_b', NOW), STATION.stationId, ceilings, {
        ...NOTHING_SPENT,
        searches: [started],
        judged: new Map([['search_a', Money.of(8.5, 'USD')]]),
      }),
    ).toThrow(MonthlyCeilingReachedError);
  });

  it('warns once a month when an admission commits four fifths of the search ceiling', () => {
    const ceilings = monthCeilingsOf(
      SearchPolicy.of({ ...POLICY_INPUT, monthlyCeiling: 25 }),
      Money.none('USD'),
    );
    const first = opened().admit(
      admission('search_a', NOW),
      STATION.stationId,
      ceilings,
      NOTHING_SPENT,
    );

    expect(first.pullEvents()).toEqual([]);

    const second = first.admit(
      admission('search_b', NOW, 'search', 10),
      STATION.stationId,
      ceilings,
      NOTHING_SPENT,
    );
    const [warning] = second.pullEvents();

    expect(second.warned).toBe(true);
    expect(warning).toBeInstanceOf(SearchMonthNearlySpent);
    expect(warning).toMatchObject({
      stationId: STATION.stationId,
      committed: Money.of(20, 'USD'),
      ceiling: Money.of(25, 'USD'),
      sizedFrom: null,
    });

    expect(
      second
        .admit(
          admission('search_c', NOW, 'search', 5),
          STATION.stationId,
          ceilings,
          NOTHING_SPENT,
        )
        .pullEvents(),
    ).toEqual([]);
  });

  it('warns by what the month spent, not by what second judgings hold for some days, so the real four fifths are still told', () => {
    const ceilings = monthCeilingsOf(
      SearchPolicy.of({ ...POLICY_INPUT, monthlyCeiling: 100 }),
      Money.none('USD'),
    );
    const during = opened().admit(
      admission('search_a', NOW),
      STATION.stationId,
      ceilings,
      {
        ...NOTHING_SPENT,
        calibrationJudging: Money.of(64, 'USD'),
        secondJudgings: Money.of(6, 'USD'),
      },
    );

    expect(during.pullEvents()).toEqual([]);
    expect(during.warned).toBe(false);

    const [warning] = during
      .admit(admission('search_b', NOW), STATION.stationId, ceilings, {
        ...NOTHING_SPENT,
        calibrationJudging: Money.of(66, 'USD'),
        secondJudgings: Money.of(3, 'USD'),
      })
      .pullEvents();

    expect(warning).toMatchObject({ committed: Money.of(86, 'USD') });
  });

  it('withdraws exactly the one admission', () => {
    const admitted = opened()
      .admit(
        admission('search_a', NOW),
        STATION.stationId,
        CEILINGS,
        NOTHING_SPENT,
      )
      .withdrawn(SearchId.of('search_a'));

    expect(admitted.admissions).toEqual([]);
  });

  it('counts a search once, however often it asks to be admitted', () => {
    const admitted = opened().admit(
      admission('search_a', NOW),
      STATION.stationId,
      CEILINGS,
      NOTHING_SPENT,
    );

    // A second admission would not fit the month of 10.
    expect(
      admitted.admit(
        admission('search_a', later(1)),
        STATION.stationId,
        CEILINGS,
        NOTHING_SPENT,
      ),
    ).toBe(admitted);
  });

  it('keeps the admission of a started search past its lease', () => {
    const started: MonthSpending = {
      ...NOTHING_SPENT,
      searches: [
        {
          id: SearchId.of('search_a'),
          holdsStation: false,
          spent: Money.of(1, 'USD'),
          budget: { ceiling: Money.of(5, 'USD') },
          spendPool: 'search',
        },
      ],
    };
    const admitted = opened()
      .admit(
        admission('search_a', NOW, 'search', 5),
        STATION.stationId,
        CEILINGS,
        NOTHING_SPENT,
      )
      .admit(
        admission('search_b', later(ADMISSION_LEASE_MS), 'search', 5),
        STATION.stationId,
        CEILINGS,
        started,
      );

    expect(admitted.admissions.map((each) => each.searchId.value)).toEqual([
      'search_a',
      'search_b',
    ]);
  });

  describe('as stored', () => {
    const stored = {
      lineId: STATION.lineId,
      workspaceId: STATION.workspaceId,
      teamId: STATION.teamId,
      month: monthStartOf(NOW),
      admissions: [admission('search_a', NOW), admission('search_b', NOW)],
      warned: true,
      version: 3,
    };

    it('comes back as it was', () => {
      const { workspaceId, teamId, admissions, warned, version } =
        LineSearchBudget.rehydrate(stored);

      expect({ workspaceId, teamId, admissions, warned, version }).toEqual({
        workspaceId: stored.workspaceId,
        teamId: stored.teamId,
        admissions: stored.admissions,
        warned: true,
        version: 3,
      });
    });

    it('opens for its line’s team, with nothing told yet', () => {
      const { workspaceId, teamId, warned } = opened();

      expect({ workspaceId, teamId, warned }).toEqual({
        workspaceId: STATION.workspaceId,
        teamId: STATION.teamId,
        warned: false,
      });
    });

    it('starts at the start of a month and holds each search once', () => {
      expect(() =>
        LineSearchBudget.rehydrate({
          ...stored,
          month: new Date(stored.month.getTime() + 1),
        }),
      ).toThrow(InconsistentStateError);
      expect(() =>
        LineSearchBudget.rehydrate({
          ...stored,
          admissions: [admission('search_a', NOW), admission('search_a', NOW)],
        }),
      ).toThrow(InconsistentStateError);
    });
  });

  it('still warns the team when it changes again or is deleted before the warning is sent', () => {
    const warning = opened().admit(
      admission('search_a', NOW),
      STATION.stationId,
      CEILINGS,
      NOTHING_SPENT,
    );
    const deleted = warning.withdrawn(SearchId.of('search_a')).delete();

    expect(deleted.isDeleted).toBe(true);
    expect(deleted.pullEvents()).toEqual([expect.any(SearchMonthNearlySpent)]);
  });
});
