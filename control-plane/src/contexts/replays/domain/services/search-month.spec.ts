import type { Canary } from '@replays/domain/aggregates/canary.aggregate';
import {
  fitsMonth,
  heldUntilEnded,
  monthCeilingsOf,
  type MonthSpending,
  monthSpendingOf,
  monthTallyOf,
  nearlySpent,
  poolOf,
  sizedSearchCeiling,
  type SpendingSearch,
  withoutSecondJudgings,
} from '@replays/domain/services/search-month';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const usd = (amount: number) => Money.of(amount, 'USD');

const policyOf = (
  monthlyCeiling: number | null,
  canaryMonthlyCeiling: number | null = 40,
) =>
  SearchPolicy.of({
    enabled: true,
    monthlyCeiling,
    canaryMonthlyCeiling,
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
  });

const search = (
  id: string,
  over: Partial<Omit<SpendingSearch, 'id'>> = {},
): SpendingSearch => ({
  id: SearchId.of(id),
  holdsStation: false,
  spent: usd(5),
  budget: { ceiling: usd(10) },
  spendPool: 'search',
  ...over,
});

const spending = (over: Partial<MonthSpending> = {}): MonthSpending => ({
  searches: [],
  judged: new Map(),
  canaryExtra: usd(0),
  judgeProposals: usd(0),
  calibrationJudging: usd(0),
  secondJudgings: usd(0),
  ...over,
});

describe('the month ceilings of a line', () => {
  it('sizes a left-out search ceiling at a fifth of the live spend, from 150 up to 1,000', () => {
    expect(sizedSearchCeiling(usd(124.56))).toEqual(usd(150));
    expect(sizedSearchCeiling(usd(2_000))).toEqual(usd(400));
    expect(sizedSearchCeiling(usd(9_000))).toEqual(usd(1_000));
  });

  it('keeps a written search ceiling, and says what it sized one from', () => {
    expect(monthCeilingsOf(policyOf(50), usd(2_000))).toEqual({
      search: usd(50),
      canary: usd(40),
      canaryMonth: 'written',
      sizedFrom: null,
    });
    expect(monthCeilingsOf(policyOf(null), usd(2_000))).toEqual({
      search: usd(400),
      canary: usd(40),
      canaryMonth: 'written',
      sizedFrom: usd(2_000),
    });
  });

  it('sizes a left-out canary month to what the line’s canaries need, up to its search month (R11 F19)', () => {
    expect(monthCeilingsOf(policyOf(null, null), usd(2_000))).toMatchObject({
      canary: usd(400),
      canaryMonth: 'sized',
    });
    expect(monthCeilingsOf(policyOf(100, null), usd(0))).toMatchObject({
      canary: usd(100),
      canaryMonth: 'sized',
    });
  });

  it('lets a second canary-aimed search in the month in while the canaries’ need fits the search month (R11 F19)', () => {
    const first = monthTallyOf(
      spending({
        searches: [
          search('a', {
            holdsStation: true,
            spent: usd(0),
            budget: { ceiling: usd(60) },
            spendPool: 'canary',
          }),
        ],
      }),
      'USD',
    );
    const sized = monthCeilingsOf(policyOf(null, null), usd(0));
    const written = monthCeilingsOf(policyOf(null, 40), usd(0));

    expect(fitsMonth(sized, first, 'canary', usd(60))).toBe(true);
    expect(fitsMonth(sized, first, 'canary', usd(91))).toBe(false);
    expect(fitsMonth(written, first, 'canary', usd(1))).toBe(false);
  });

  it('sends a change proposed for a canary to the canary pool, but keeps a search whose seed replayed the pattern’s tasks in the search pool (DOP-59)', () => {
    expect(poolOf({ setOutToProveByReplay: false })).toBe('canary');
    expect(poolOf({ setOutToProveByReplay: true })).toBe('search');
    expect(poolOf(null)).toBe('search');
  });
});

describe('what the month gets back when a search ends', () => {
  const heldBy = (
    over: Partial<Omit<SpendingSearch, 'id'>>,
    judged: Money | null = null,
    currency = 'USD',
  ) =>
    heldUntilEnded(
      spending({
        searches: [
          search('other', { holdsStation: true, budget: { ceiling: usd(70) } }),
          search('a', { holdsStation: true, ...over }),
        ],
        judged: new Map(judged ? [['a', judged]] : []),
      }),
      SearchId.of('a'),
      currency,
    );

  it('is what it holds beyond what it spent and what judging it cost', () => {
    const budget = { ceiling: usd(30), judgingPart: usd(12) };

    expect(heldBy({ spent: usd(1) })).toEqual(usd(9));
    expect(heldBy({ spent: usd(4), budget }, usd(5))).toEqual(usd(21));
    // Judging past what the ceiling kept for it adds to what the month holds, and is spent.
    expect(heldBy({ spent: usd(4), budget }, usd(14))).toEqual(usd(14));
    expect(heldBy({ spent: usd(31), budget }, usd(1))).toEqual(usd(0));
  });

  it('is nothing of a search that ended, that started in an earlier month, or whose ceiling is in another currency', () => {
    expect(heldBy({ holdsStation: false })).toEqual(usd(0));
    expect(heldUntilEnded(spending(), SearchId.of('a'), 'USD')).toEqual(usd(0));
    expect(heldBy({ spent: usd(1) }, null, 'EUR')).toEqual(Money.none('EUR'));
  });
});

describe('the month tally', () => {
  it('counts an active search at its ceiling until it spends past it, with its judging on top', () => {
    const tally = monthTallyOf(
      spending({
        searches: [
          search('a', { holdsStation: true, spent: usd(1) }),
          search('b', { holdsStation: true, spent: usd(12) }),
          search('c'),
          search('d', { spent: Money.of(5, 'EUR') }),
        ],
        judged: new Map([
          ['a', usd(2)],
          ['c', usd(4.5)],
        ]),
      }),
      'USD',
    );

    expect(tally.search).toEqual(usd(10 + 2 + 12 + 5 + 4.5));
    expect(tally.canary).toEqual(usd(0));
  });

  it('counts a search whose ceiling pays for its judging at that ceiling, and judging past what it kept for it on top (R10-21)', () => {
    const kept = (id: string, spent: number, judged: number) =>
      monthTallyOf(
        spending({
          searches: [
            search(id, {
              holdsStation: true,
              spent: usd(spent),
              budget: { ceiling: usd(30), judgingPart: usd(12) },
            }),
          ],
          judged: new Map([[id, usd(judged)]]),
        }),
        'USD',
      ).search;

    // "Up to $30 a search" holds $30, judging included.
    expect(kept('within', 4, 5)).toEqual(usd(30));
    // Judging past the 12 USD it kept for it adds on.
    expect(kept('judged-past', 4, 14)).toEqual(usd(32));
    // Once it spent past its whole ceiling, it counts what was spent.
    expect(kept('ran-past', 19, 13)).toEqual(usd(32));
    expect(kept('ran-past-the-whole', 31, 1)).toEqual(usd(32));
  });

  it('holds the whole ceiling of a search whose runs spent past their part of it, as judging them is still to come', () => {
    const committed = (spent: number, judged: number) =>
      monthTallyOf(
        spending({
          searches: [
            search('a', {
              holdsStation: true,
              spent: usd(spent),
              budget: { ceiling: usd(30), judgingPart: usd(12) },
            }),
          ],
          judged: new Map([['a', usd(judged)]]),
        }),
        'USD',
      ).search;

    expect(committed(18, 0)).toEqual(usd(30));
    expect(committed(19, 0)).toEqual(usd(30));
    expect(committed(19, 11)).toEqual(usd(30));
  });

  it('counts a search that waits for gate tasks at what it spent and what it keeps for their replays', () => {
    expect(
      monthTallyOf(
        spending({
          searches: [search('waiting', { spent: usd(4), held: usd(3) })],
        }),
        'USD',
      ).search,
    ).toEqual(usd(7));
  });

  it('keeps canary proposals and canaries out of the search pool', () => {
    const tally = monthTallyOf(
      spending({
        searches: [
          search('replay', { spent: usd(30) }),
          search('canary', { spent: usd(3), spendPool: 'canary' }),
        ],
        judged: new Map([['canary', usd(1)]]),
        canaryExtra: usd(2.5),
        judgeProposals: usd(0),
        calibrationJudging: usd(0),
        secondJudgings: usd(0),
      }),
      'USD',
    );

    expect(tally).toEqual({ search: usd(30), canary: usd(6.5) });
  });

  it('fits a search only when its ceiling fits what is left of its pool', () => {
    const ceilings = monthCeilingsOf(policyOf(50), usd(0));
    const spent = monthTallyOf(
      spending({ searches: [search('a', { spent: usd(45) })] }),
      'USD',
    );

    expect(fitsMonth(ceilings, spent, 'search', usd(10))).toBe(false);
    expect(fitsMonth(ceilings, spent, 'search', usd(5))).toBe(true);
    expect(fitsMonth(ceilings, spent, 'canary', usd(10))).toBe(true);
  });

  it('is nearly spent from four fifths of the search ceiling', () => {
    const ceilings = monthCeilingsOf(policyOf(50), usd(0));
    const tallied = (amount: number) =>
      monthTallyOf(
        spending({ searches: [search('a', { spent: usd(amount) })] }),
        'USD',
      );

    expect(nearlySpent(ceilings, tallied(39.99))).toBe(false);
    expect(nearlySpent(ceilings, tallied(40))).toBe(true);
  });

  it('sums each search’s judging and what canaries cost over live, a running one at least at its ceiling, in the line’s currency', () => {
    const judging = (searchId: string, amount: number, currency = 'USD') => ({
      workspaceId: WorkspaceId.of('ws_1'),
      purpose: 'replays.change-judge',
      key: `${searchId}-${amount}`,
      searchId: SearchId.of(searchId),
      spent: Money.of(amount, currency),
      at: new Date(),
    });
    const canary = (extraCost: number, currency = 'USD', isRunning = false) =>
      partial<Canary>({
        isRunning,
        plan: partial<Canary['plan']>({ currency, ceiling: 10 }),
        reading: partial<NonNullable<Canary['reading']>>({ extraCost }),
      });
    const spent = monthSpendingOf({
      searches: [],
      judgeSpends: [
        judging('a', 1),
        judging('a', 0.5),
        judging('b', 2),
        judging('b', 9, 'EUR'),
      ],
      canaries: [
        canary(3),
        canary(-1),
        canary(4, 'EUR'),
        canary(2, 'USD', true),
        canary(12, 'USD', true),
      ],
      currency: 'USD',
    });

    expect(spent.judged).toEqual(
      new Map([
        ['a', usd(1.5)],
        ['b', usd(2)],
      ]),
    );
    // Running canaries hold their ceiling of 10 until they spend past it.
    expect(spent.canaryExtra).toEqual(usd(3 + 10 + 12));
  });

  it('holds the ceiling of a running canary that nobody has read yet', () => {
    const spent = monthSpendingOf({
      searches: [],
      judgeSpends: [],
      canaries: [
        partial<Canary>({
          isRunning: true,
          plan: partial<Canary['plan']>({ currency: 'USD', ceiling: 10 }),
          reading: null,
        }),
      ],
      currency: 'USD',
    });

    expect(spent.canaryExtra).toEqual(usd(10));
  });

  it('holds the estimate of a judge proposal that is proving until it spends past it, and then what it spent', () => {
    const proposal = (proving: boolean, estimate: number, cost: number) => ({
      proving,
      estimate: usd(estimate),
      spent: usd(cost),
    });
    const held = (proposals: Parameters<typeof proposal>[]) =>
      monthSpendingOf({
        searches: [],
        judgeSpends: [],
        canaries: [],
        proposals: proposals.map((each) => proposal(...each)),
        currency: 'USD',
      }).judgeProposals;

    expect(held([[true, 5, 2]])).toEqual(usd(5));
    expect(held([[true, 5, 7]])).toEqual(usd(7));
    expect(held([[false, 5, 2]])).toEqual(usd(2));
    expect(
      held([
        [true, 5, 2],
        [false, 5, 1],
      ]),
    ).toEqual(usd(6));
  });

  it('counts judging the line’s calibrations outside a search in the search pool, in the line’s currency (DOP-77)', () => {
    const judging = (key: string, amount: number, currency = 'USD') => ({
      workspaceId: WorkspaceId.of('ws_1'),
      purpose: 'replays.change-judge',
      key,
      replayId: ReplayId.of('replay_calibration'),
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
      spent: Money.of(amount, currency),
      at: new Date(),
    });
    const spent = monthSpendingOf({
      searches: [search('a')],
      judgeSpends: [],
      canaries: [],
      replayJudgeSpends: [
        judging('run_1', 0.25),
        judging('run_2', 0.5),
        judging('run_3', 4, 'EUR'),
      ],
      currency: 'USD',
    });

    expect(spent.calibrationJudging).toEqual(usd(0.75));
    expect(monthTallyOf(spent, 'USD')).toEqual({
      search: usd(5.75),
      canary: usd(0),
    });
  });

  it('holds what second judgings are expected to cost while their verdicts are out, on top of what is spent, in the search pool', () => {
    const spent = monthSpendingOf({
      searches: [search('a')],
      judgeSpends: [],
      canaries: [],
      secondJudgingsOut: Array.from({ length: 40 }, () => ({ search: null })),
      currency: 'USD',
    });

    expect(monthTallyOf(spent, 'USD')).toEqual({
      search: usd(5 + 6),
      canary: usd(0),
    });
    expect(monthTallyOf(withoutSecondJudgings(spent), 'USD').search).toEqual(
      usd(5),
    );
  });

  it('holds nothing for the second judgings of a search that holds its station, which its own ceiling pays for', () => {
    const { secondJudgings } = monthSpendingOf({
      searches: [],
      judgeSpends: [],
      canaries: [],
      secondJudgingsOut: [
        { search: { holdsStation: true } },
        { search: { holdsStation: false } },
      ],
      currency: 'USD',
    });

    expect(secondJudgings).toEqual(usd(0.15));
  });
});
