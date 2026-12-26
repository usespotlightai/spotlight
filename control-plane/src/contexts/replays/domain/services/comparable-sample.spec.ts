import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aBudget,
  BY,
  candidateOf,
  endOf,
  FINGERPRINT,
  measuresOf,
  runIds,
  slots,
  later,
  NOW,
  aSet,
  replayedAs,
  replayFor,
  sha256,
} from '@replays/domain/replays.fake-spec';
import {
  calibrationCost,
  calibrationJudging,
  calibrationShortfall,
  type ConfigPrice,
  comparableShortfall,
  ceilingThatSuffices,
  configPriceOf,
  MIN_LIVE_RUNS_OF_CONFIG,
  observedCostPerRun,
  patternCeilingNeeded,
  patternSearchCeiling,
  patternSeedJudging,
  perRunOf,
  runPricesOf,
  searchShortfall,
  calibrationJudgingPart,
  calibrationStartNeed,
  judgedSearchBudget,
  liveRunsAwaitedOf,
  replayRunPricesOf,
  seedCalibrationTasks,
  seedPricesCalibration,
} from '@replays/domain/services/comparable-sample';
import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import {
  judgingPartOf,
  judgingShareOf,
} from '@replays/domain/services/judging-price';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import {
  MAX_CEILING,
  Money,
  wholeCeilingOf,
} from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { describe, expect, it } from 'vitest';

const SET = aSet(20);

const SPLIT = HeldOutSplit.drawn({
  searchId: SearchId.of('search_1'),
  entries: SET.entries,
  hash: sha256,
});

const usd = (amount: number) => Money.of(amount, 'USD');

const replayed = (amount: number): ConfigPrice => ({
  kind: 'priced',
  perRun: usd(amount),
  p90: usd(amount),
  from: 'replay',
  judging: null,
});

describe('observedCostPerRun', () => {
  it('averages what each replayed run of the live config cost, in the ceiling’s currency', () => {
    const live = replayedAs(
      replayFor(SET, 'replay_live', 'candidate_live', null, true),
      () => 'completed',
      0.3,
    );

    expect(observedCostPerRun([live], 'USD')?.amount).toBeCloseTo(0.3);
    expect(observedCostPerRun([live], 'EUR')).toBeNull();
    expect(observedCostPerRun([], 'USD')).toBeNull();
  });
  it('reads the newest priced replay, as an older one may predate a price change', () => {
    const liveAt = (id: string, at: Date, cost: number) =>
      replayedAs(
        Replay.start({
          judge: A_TEAM_JUDGE,
          id: ReplayId.of(id),
          set: SET.snapshot,
          candidate: candidateOf('live', 'candidate_live').asReplayed,
          baseline: true,
          ceiling: Money.ceiling(100, 'USD'),
          at,
          by: BY,
        }),
        () => 'completed',
        cost,
      );

    expect(
      observedCostPerRun(
        [
          liveAt('replay_newer', later(60_000), 0.2),
          liveAt('replay_older', NOW, 5),
        ],
        'USD',
      )?.amount,
    ).toBeCloseTo(0.2);

    const reserved = Replay.start({
      judge: A_TEAM_JUDGE,
      id: ReplayId.of('replay_cut'),
      set: SET.snapshot,
      candidate: candidateOf('live', 'candidate_live').asReplayed,
      baseline: true,
      ceiling: Money.ceiling(100, 'USD'),
      at: later(120_000),
      by: BY,
    }).reserving(slots(1), runIds(), new Date());
    const run = present(reserved.entries.find((each) => each.run)?.run);
    const unfinished = reserved
      .confirm(run, FINGERPRINT, NOW)
      .recordRunEnd(run, endOf('completed'))
      .measure(run, measuresOf(0.01, 60_000, 10), later(121_000));

    expect(unfinished.current).toBe('running');
    expect(
      observedCostPerRun(
        [unfinished, liveAt('replay_newer', later(60_000), 0.2)],
        'USD',
      )?.amount,
    ).toBeCloseTo(0.2);
  });

  // r11-a Code Review (R11-P3-16): 01f62479 ran 20 runs at $0.22 and stopped at its ceiling; an older replay finished cheaper.
  it('reads the newest replay that priced enough runs, though it stopped before it finished', () => {
    const finished = replayedAs(
      Replay.start({
        judge: A_TEAM_JUDGE,
        id: ReplayId.of('replay_finished'),
        set: SET.snapshot,
        candidate: candidateOf('live', 'candidate_live').asReplayed,
        baseline: true,
        ceiling: Money.ceiling(100, 'USD'),
        at: NOW,
        by: BY,
      }),
      () => 'completed',
      0.08,
    );
    const pricedUnfinished = (runs: number) => {
      const reserved = Replay.start({
        judge: A_TEAM_JUDGE,
        id: ReplayId.of(`replay_cut_${runs}`),
        set: SET.snapshot,
        candidate: candidateOf('live', 'candidate_live').asReplayed,
        baseline: true,
        ceiling: Money.ceiling(100, 'USD'),
        at: later(120_000),
        by: BY,
      }).reserving(slots(runs), runIds(), new Date());

      return reserved.entries.reduce((built, entry) => {
        const run = entry.run;

        return run
          ? built
              .confirm(run, FINGERPRINT, NOW)
              .recordRunEnd(run, endOf('completed'))
              .measure(run, measuresOf(0.22, 60_000, 10), later(121_000))
          : built;
      }, reserved);
    };

    expect(
      observedCostPerRun([pricedUnfinished(10), finished], 'USD')?.amount,
    ).toBeCloseTo(0.22);
    expect(
      observedCostPerRun([pricedUnfinished(9), finished], 'USD')?.amount,
    ).toBeCloseTo(0.08);
  });
});

describe('comparableShortfall', () => {
  it('says nothing when the seed’s share and the ceiling afford enough paired tasks', () => {
    expect(
      comparableShortfall(
        aBudget({ ceiling: 100 }),
        SPLIT,
        false,
        replayed(0.3),
      ),
    ).toBeNull();
    expect(
      comparableShortfall(aBudget({ ceiling: 1 }), SPLIT, false, null),
    ).toBeNull();
  });

  it('names the ceiling a minimal comparison needs when the live config costs too much a run', () => {
    const budget = aBudget({ ceiling: 10, iterations: 1 });
    const shortfall = comparableShortfall(budget, SPLIT, false, replayed(3));

    expect(shortfall).toMatchObject({
      perRun: usd(3),
      ceiling: Money.ceiling(10, 'USD'),
      tasks: MIN_PAIRED_TASKS,
    });
    expect(shortfall?.needed.amount).toBeGreaterThan(
      budget.comparisonCost(usd(3), MIN_PAIRED_TASKS).amount * 2,
    );
    expect(
      comparableShortfall(
        aBudget({ ceiling: present(shortfall).needed.amount, iterations: 1 }),
        SPLIT,
        false,
        replayed(3),
      ),
    ).toBeNull();
  });

  it('says when the config’s own live runs priced it, as no replay did (DOP-43)', () => {
    expect(
      comparableShortfall(
        aBudget({ ceiling: 10, iterations: 1 }),
        SPLIT,
        false,
        {
          kind: 'priced',
          perRun: usd(3),
          p90: usd(3),
          from: 'live-runs',
          judging: null,
        },
      ),
    ).toMatchObject({ pricedFrom: 'live-runs', perRun: usd(3) });
    expect(
      comparableShortfall(aBudget({ ceiling: 1 }), SPLIT, false, {
        kind: 'awaiting-live-runs',
        runs: 0,
        needed: MIN_LIVE_RUNS_OF_CONFIG,
      }),
    ).toBeNull();
  });

  it('refuses a ceiling a capped seed leaves too little of to compare one candidate on the gate’s minimum, and takes one that does', () => {
    const set = aSet(30);
    const split = HeldOutSplit.drawn({
      searchId: SearchId.of('search_1'),
      entries: set.entries,
      hash: sha256,
    });
    const budget = aBudget({ ceiling: 10, iterations: 3, perIteration: 2 });

    expect(comparableShortfall(budget, split, true, replayed(0.15))).toBeNull();
    expect(
      comparableShortfall(budget, split, true, replayed(0.4)),
    ).toMatchObject({
      tasks: MIN_PAIRED_TASKS,
    });
  });
});

describe('calibrationShortfall', () => {
  // tp-d Implementation (DOP-41): 20 tasks, a $10 search ceiling, and replays that cost about $2.08 a run.
  const budget = aBudget({ ceiling: 10, iterations: 3, perIteration: 2 });

  it('says nothing when the seed’s share pays for the fewest paired tasks, or no replay priced the live config yet', () => {
    expect(calibrationShortfall(budget, SPLIT, replayed(0.13), 10)).toBeNull();
    expect(calibrationShortfall(budget, SPLIT, null, 10)).toBeNull();
  });

  it('names the search ceiling whose seed share replays the fewest tasks twice, and takes that ceiling', () => {
    const shortfall = calibrationShortfall(budget, SPLIT, replayed(2.08), 10);

    expect(shortfall).toMatchObject({
      purpose: 'calibration',
      perRun: usd(2.08),
      ceiling: Money.ceiling(10, 'USD'),
      tasks: 10,
    });
    expect(present(shortfall).needed.amount).toBeGreaterThan(
      calibrationCost({ p90: usd(2.08) }, 10, 4).amount,
    );
    expect(
      calibrationShortfall(
        aBudget({
          ceiling: present(shortfall).needed.amount,
          iterations: 3,
          perIteration: 2,
        }),
        SPLIT,
        replayed(2.08),
        10,
      ),
    ).toBeNull();
  });

  it('lets the seed take the answer’s share too, which a seed stopped at its ceiling never replays (R11-P3-15)', () => {
    const { seedReplay, seedCalibration } = budget.splitCeiling(SPLIT, true);
    const between = (seedReplay.amount + seedCalibration.amount) / 2;
    const perRun = between / (2 * 10 + 4);

    expect(seedCalibration.amount).toBeGreaterThan(seedReplay.amount);
    expect(
      calibrationShortfall(budget, SPLIT, replayed(perRun), 10),
    ).toBeNull();
    expect(
      calibrationShortfall(budget, SPLIT, replayed(perRun * 1.5), 10),
    ).not.toBeNull();
  });

  it('prices both repeats of each task, whatever the search’s own repeats, and the runs in flight', () => {
    expect(calibrationCost({ p90: usd(0.5) }, 10, 2)).toEqual(usd(11));
  });

  it('never prices more runs in flight than the calibration pairs, however wide the search', () => {
    expect(calibrationCost({ p90: usd(0.5) }, 2, 50)).toEqual(usd(4));
  });
});

describe('searchShortfall (DOP-54)', () => {
  // Row 4 of tp-c Implementation: priced from live runs at about 0.82 USD, not calibrated, a 10 USD ceiling.
  const live = (amount: number): ConfigPrice => ({
    kind: 'priced',
    perRun: usd(amount),
    p90: usd(amount),
    from: 'live-runs',
    judging: null,
  });
  const at = (ceiling: number) =>
    aBudget({ ceiling, iterations: 3, perIteration: 2 });
  const shortOf = (ceiling: number, calibrationTasks: number | null) =>
    searchShortfall({
      budget: at(ceiling),
      split: SPLIT,
      calibrates: calibrationTasks !== null,
      price: live(0.82),
      calibrationTasks,
      patternTasks: 0,
      claimMarks: 0,
    });

  it('names one ceiling that pays for calibrating first as well as comparing, so the next refusal does not ask for more', () => {
    const comparing = present(
      comparableShortfall(at(10), SPLIT, true, live(0.82)),
    );
    const shortfall = present(shortOf(10, 20));

    // Raising only to what comparing needs left the calibration short.
    expect(
      calibrationShortfall(at(comparing.needed.amount), SPLIT, live(0.82), 20),
    ).not.toBeNull();
    expect(shortfall.needed.amount).toBeGreaterThan(comparing.needed.amount);
    expect(shortfall).toMatchObject({
      calibratedTasks: 20,
      comparedTasks: MIN_PAIRED_TASKS,
      ceiling: Money.ceiling(10, 'USD'),
    });
    expect(shortOf(shortfall.needed.amount, 20)).toBeNull();
  });

  it('names a ceiling that is enough once it is set, though the share kept for judging grows with it', () => {
    const refusedAt = (ceiling: number) =>
      searchShortfall({
        budget: aBudget({ ceiling, iterations: 1, perIteration: 1 }),
        split: SPLIT,
        calibrates: true,
        price: {
          kind: 'priced',
          perRun: usd(0.41),
          p90: usd(0.902),
          from: 'replay',
          judging: usd(0.45),
        },
        calibrationTasks: 10,
        patternTasks: 0,
        claimMarks: 1,
      });
    const named = present(refusedAt(20));

    expect(named.ceiling).toEqual(Money.ceiling(20, 'USD'));
    expect(refusedAt(named.needed.amount)).toBeNull();
    expect(refusedAt(wholeCeilingOf(named.needed).amount)).toBeNull();
    expect(refusedAt(named.needed.amount * 0.95)).not.toBeNull();
  });

  it('names what a search needs past the highest ceiling a person can set', () => {
    const short = present(
      searchShortfall({
        budget: aBudget({ ceiling: 100, iterations: 1, perIteration: 2 }),
        split: SPLIT,
        calibrates: true,
        price: {
          kind: 'priced',
          perRun: usd(0.68),
          p90: usd(0.68),
          from: 'replay',
          judging: usd(4.5),
        },
        calibrationTasks: 10,
        patternTasks: 12,
        claimMarks: 2,
      }),
    );

    expect(short.needed.amount).toBeGreaterThan(MAX_CEILING);
    expect(present(short.judging).isWithin(short.needed)).toBe(true);
  });

  it('names no calibration when the search does not calibrate, and nothing at a ceiling that pays for all', () => {
    expect(present(shortOf(5, null)).calibratedTasks).toBeNull();
    expect(shortOf(500, 10)).toBeNull();
    expect(
      searchShortfall({
        budget: at(10),
        split: SPLIT,
        calibrates: true,
        price: null,
        calibrationTasks: 10,
        patternTasks: 0,
        claimMarks: 0,
      }),
    ).toBeNull();
  });

  it('counts the pattern’s pairs into the figure once the search is refused anyway, and alone leaves them to their own refusal', () => {
    const withPattern = (ceiling: number, patternTasks: number) =>
      searchShortfall({
        budget: at(ceiling),
        split: SPLIT,
        calibrates: false,
        price: live(0.82),
        calibrationTasks: null,
        patternTasks,
        claimMarks: 0,
      });
    const without = present(withPattern(5, 0));
    const pattern = present(withPattern(5, 20));

    expect(pattern.needed.amount).toBeGreaterThanOrEqual(without.needed.amount);
    expect(
      patternCeilingNeeded(
        at(pattern.needed.amount),
        SPLIT,
        false,
        usd(0.82 * 40),
      ),
    ).toBeNull();
    expect(withPattern(pattern.needed.amount, 20)).toBeNull();
  });
});

describe('patternSearchCeiling', () => {
  const PRICE: ConfigPrice = {
    kind: 'priced',
    perRun: usd(0.41),
    p90: usd(0.41),
    from: 'replay',
    judging: usd(0.45),
  };
  const refusedAt = (ceiling: Money) => {
    const input = {
      split: SPLIT,
      calibrates: false,
      price: PRICE,
      claimMarks: 1,
    };

    return patternSearchCeiling({
      ...input,
      budget: judgedSearchBudget(
        aBudget({ ceiling: ceiling.amount, iterations: 1, perIteration: 1 }),
        SPLIT,
        false,
        PRICE,
        1,
      ),
      cost: usd(0.41 * 36),
    });
  };

  it('names a ceiling that is enough once it is set, though the share kept for judging grows with it', () => {
    const named = present(refusedAt(usd(20)));

    expect(refusedAt(named)).toBeNull();
    expect(refusedAt(wholeCeilingOf(named))).toBeNull();
    expect(refusedAt(usd(named.amount * 0.95))).not.toBeNull();
  });
});

describe('ceilingThatSuffices', () => {
  it('goes on by whole amounts when cents do not settle it, so it never names a ceiling known to be too low', () => {
    const until = (enough: number, step: number) =>
      ceilingThatSuffices(usd(5), (ceiling) =>
        ceiling.amount >= enough ? null : usd(ceiling.amount + step),
      );

    expect(until(5.1, 0.01)).toEqual(usd(5.1));
    expect(until(50, 0.01)).toEqual(usd(50));
    expect(until(50, 0)).toEqual(usd(50));
  });

  it('stops above the highest ceiling a person can set', () => {
    expect(ceilingThatSuffices(usd(5), (ceiling) => ceiling)).toEqual(
      usd(MAX_CEILING + 1),
    );
  });
});

describe('configPriceOf (DOP-43)', () => {
  const runs = (onConfig: number, onOtherConfigs: number, costs: number[]) => ({
    onConfig,
    onOtherConfigs,
    latestCosts: costs.map(usd),
    newestAt: null,
  });

  it('prices the config from its newest replay before its live runs', () => {
    expect(
      configPriceOf(
        { perRun: usd(2.08), p90: usd(2.08), at: NOW },
        runs(0, 30, []),
        'USD',
      ),
    ).toEqual(replayed(2.08));
  });

  it('prices the config from its own live runs when they ended after its newest replay started, and from the replay when it is newer (R11-P3-16)', () => {
    const replay = { perRun: usd(0.08), p90: usd(0.1), at: NOW };
    const liveAt = (at: Date) => ({
      ...runs(20, 30, [0.2, 0.22, 0.24]),
      newestAt: at,
    });

    expect(configPriceOf(replay, liveAt(later(60_000)), 'USD')).toMatchObject({
      kind: 'priced',
      from: 'live-runs',
    });
    expect(
      perRunOf(configPriceOf(replay, liveAt(later(60_000)), 'USD'))?.amount,
    ).toBeCloseTo(0.22);
    expect(
      configPriceOf(replay, liveAt(new Date(NOW.getTime() - 60_000)), 'USD'),
    ).toEqual({ ...replayed(0.08), p90: usd(0.1) });
  });

  // r11-a Implementation: 95eace65 replayed at $0.48 a run while live runs cost about $0.16.
  it('keeps a newer replay price over newer live runs that cost less, so a retry is not planned short again (R11-P3-16)', () => {
    const replay = { perRun: usd(0.48), p90: usd(0.6), at: NOW };
    const live = {
      ...runs(20, 30, [0.15, 0.16, 0.17]),
      newestAt: later(60_000),
    };

    expect(configPriceOf(replay, live, 'USD')).toEqual({
      ...replayed(0.48),
      p90: usd(0.6),
    });
  });

  // tp-d Implementation: 30 live runs at about $0.14 on the config before effort max, none on it.
  it('waits for live runs of a config that replaced another, never pricing it from the other’s', () => {
    expect(configPriceOf(null, runs(2, 30, [2.1, 1.9]), 'USD')).toEqual({
      kind: 'awaiting-live-runs',
      runs: 2,
      needed: MIN_LIVE_RUNS_OF_CONFIG,
    });
  });

  it('averages the config’s own priced live runs, in the ceiling’s currency, once it has enough', () => {
    const price = configPriceOf(null, runs(3, 30, [2.1, 1.9, 2.0]), 'USD');

    expect(price).toMatchObject({ kind: 'priced', from: 'live-runs' });
    expect(perRunOf(price)?.amount).toBeCloseTo(2);
    expect(configPriceOf(null, runs(3, 30, [2.1]), 'EUR')).toEqual({
      kind: 'unpriced',
    });
  });

  it('leaves a station that only ever ran its live config unpriced until a run is priced, without waiting', () => {
    expect(configPriceOf(null, runs(0, 0, []), 'USD')).toEqual({
      kind: 'unpriced',
    });
    expect(configPriceOf(null, runs(1, 0, [0.5]), 'USD')).toEqual({
      kind: 'priced',
      perRun: usd(0.5),
      p90: usd(0.5),
      from: 'live-runs',
      judging: null,
    });
  });

  it('carries the price of a session of the station’s judge with the run’s (R10-13)', () => {
    expect(
      configPriceOf(
        { perRun: usd(0.32), p90: usd(0.32), at: NOW },
        runs(0, 0, []),
        'USD',
        { perSession: usd(0.23), mean: usd(0.2) },
      ),
    ).toEqual({
      kind: 'priced',
      perRun: usd(0.32),
      p90: usd(0.32),
      from: 'replay',
      judgingMean: usd(0.2),
      judging: usd(0.23),
    });
  });
});

describe('seedPricesCalibration (R10-34, R10-33)', () => {
  it('prices the calibration a seed starts with, a canary-aimed one too', () => {
    expect(seedPricesCalibration(true, { refuses: true })).toBe(true);
  });

  it('prices none when the seed does not calibrate or the standard only warns', () => {
    expect(seedPricesCalibration(false, { refuses: true })).toBe(false);
    expect(seedPricesCalibration(true, { refuses: false })).toBe(false);
  });
});

describe('liveRunsAwaitedOf (R10-34)', () => {
  const awaiting = { kind: 'awaiting-live-runs', runs: 1, needed: 3 } as const;

  it('waits for live runs only when the seed prices a calibration from them', () => {
    expect(liveRunsAwaitedOf(true, awaiting)).toEqual({ runs: 1, needed: 3 });
    expect(liveRunsAwaitedOf(false, awaiting)).toBeNull();
    expect(liveRunsAwaitedOf(true, { kind: 'unpriced' })).toBeNull();
    expect(liveRunsAwaitedOf(true, null)).toBeNull();
  });
});

describe('judging on top of the ceiling (R10-13)', () => {
  it('judges every run of a calibration twice, and each original’s own work once (R11-P3-18)', () => {
    expect(calibrationJudging(usd(0.23), 10)).toEqual(usd(11.5));
    expect(calibrationJudging(null, 10)).toBeNull();
  });

  it('judges the pattern’s pairs once each, and twice when the seed calibrates the station', () => {
    expect(patternSeedJudging(usd(0.25), 6, false, 3, 0)).toEqual(usd(1.5));
    // Calibrating, it also judges the work of each of the 3 originals once (R11-P3-18).
    expect(patternSeedJudging(usd(0.25), 6, true, 3, 0)).toEqual(usd(3.75));
    expect(patternSeedJudging(null, 6, true, 3, 0)).toBeNull();
  });
});

describe('judging inside the ceiling (R10-21)', () => {
  // Lab / Pricey: a run of the live config about 0.28 USD, a session of its judge about 0.23 USD.
  const pricey = (
    judging: number | null,
  ): Extract<ConfigPrice, { readonly kind: 'priced' }> => ({
    kind: 'priced',
    perRun: usd(0.28),
    p90: usd(0.376),
    from: 'replay',
    judging: judging === null ? null : usd(judging),
  });

  it('keeps the share of a ceiling that judging its runs takes', () => {
    // Judged once, beside an agent's tenth: 0.23 × 0.9 / 0.28 against 1 + that.
    expect(
      judgingShareOf({
        perRun: usd(0.28),
        perSession: usd(0.23),
        sessionsPerRun: 1,
        unjudged: 0.1,
      }),
    ).toBeCloseTo(0.7393 / 1.7393, 3);
    expect(
      judgingShareOf({
        perRun: usd(0.28),
        perSession: null,
        sessionsPerRun: 1,
      }),
    ).toBe(0);
    expect(judgingPartOf(usd(30), 0.4251)).toEqual(usd(12.75));
  });

  it('starts a search that keeps part of its ceiling for judging, so runs and judging stay within it', () => {
    const asked = aBudget({ ceiling: 30, iterations: 1 });
    const kept = judgedSearchBudget(asked, SPLIT, true, pricey(0.23), 0);

    expect(kept.ceiling).toEqual(usd(30));
    expect(kept.judgingPart.amount).toBeGreaterThan(12);
    expect(kept.runCeiling.plus(kept.judgingPart)).toEqual(usd(30));
    // Every share of the ceiling's split is taken from what runs may spend.
    expect(
      kept.splitCeiling(SPLIT, true).perRun.amount /
        asked.splitCeiling(SPLIT, true).perRun.amount,
    ).toBeCloseTo(kept.runCeiling.amount / 30, 2);
    // Unpriced, it keeps nothing and judging is only caught as it is spent.
    expect(
      judgedSearchBudget(asked, SPLIT, true, pricey(null), 0).judgingPart,
    ).toEqual(usd(0));
  });

  it('asks for a search ceiling that pays for its runs and judging them, and says how much of it judging takes', () => {
    const input = {
      budget: aBudget({ ceiling: 8, iterations: 1 }),
      split: SPLIT,
      calibrates: true,
      calibrationTasks: 10,
      patternTasks: 0,
      claimMarks: 0,
    };
    const runsOnly = present(
      searchShortfall({ ...input, price: pricey(null) }),
    );
    const judged = present(searchShortfall({ ...input, price: pricey(0.23) }));
    const kept = judgedSearchBudget(
      input.budget.withCeiling(judged.needed),
      SPLIT,
      true,
      pricey(0.23),
      0,
    );

    expect(runsOnly.judging).toBeNull();
    expect(judged.needed.amount).toBeCloseTo(
      runsOnly.needed.amount / (1 - kept.judgingShare),
      0,
    );
    expect(judged.judging).toEqual(
      judgingPartOf(judged.needed, kept.judgingShare),
    );
  });

  it('needs a calibration’s runs and judging them, each twice, and each original’s own work once, within the replay_check ceiling', () => {
    // Pricey: 20 runs at 0.28 USD with room for dearer runs, dearer than 0.376 USD, and 50 judgings at 0.23 USD, 10 of them of the originals’ own work (R11-P3-18).
    expect(calibrationStartNeed(pricey(0.23), 10)).toEqual(usd(8.4 + 11.5));
    expect(calibrationStartNeed(pricey(null), 10)).toEqual(usd(8.4));
    // Each run judged twice and every other one's original once: 0.575 / 0.28 against 1 + that.
    expect(calibrationJudgingPart(usd(20), pricey(0.23))).toEqual(usd(13.45));
    expect(calibrationJudgingPart(usd(20), null)).toEqual(usd(0));
  });
});

// Lab / Pricey's calibration e2c59524: 22 runs from 0.16 to 0.56 USD, priced at about 0.32 before it; it stopped one pair short.
const PRICEY_RUNS = [
  0.298, 0.351, 0.558, 0.299, 0.276, 0.233, 0.336, 0.346, 0.281, 0.258, 0.233,
  0.332, 0.229, 0.376, 0.157, 0.211, 0.227, 0.306, 0.413, 0.252, 0.216, 0.191,
].map(usd);

describe('a calibration ceiling with a margin (R10-12)', () => {
  it('prices a config’s runs by their mean and by the dearest run but the top tenth', () => {
    const prices = present(runPricesOf(PRICEY_RUNS, 'USD'));

    expect(prices.perRun.amount).toBeCloseTo(0.29, 2);
    expect(prices.p90).toEqual(usd(0.376));
    expect(runPricesOf([usd(0.5)], 'USD')?.p90).toEqual(usd(0.5));
    expect(runPricesOf(PRICEY_RUNS, 'EUR')).toBeNull();
    expect(runPricesOf([], 'USD')).toBeNull();
  });

  it('refuses a calibrating search whose seed share pays for the mean but not the margin, and names the ceiling that does', () => {
    const price: ConfigPrice = {
      kind: 'priced',
      ...present(runPricesOf(PRICEY_RUNS, 'USD')),
      from: 'replay',
      judging: null,
    };
    const meanOnly: ConfigPrice = { ...price, p90: price.perRun };
    const at = (ceiling: number) =>
      aBudget({ ceiling, iterations: 1, perIteration: 1 });
    // The ceiling a search was sized to before: the seed share pays for exactly 20 runs at the mean.
    const sizedToMean = present(
      calibrationShortfall(at(5), SPLIT, meanOnly, 10),
    ).needed.amount;

    expect(
      calibrationShortfall(at(sizedToMean), SPLIT, meanOnly, 10),
    ).toBeNull();

    const shortfall = present(
      calibrationShortfall(at(sizedToMean), SPLIT, price, 10),
    );

    expect(shortfall.purpose).toBe('calibration');
    expect(
      calibrationShortfall(
        aBudget({
          ceiling: shortfall.needed.amount,
          iterations: 1,
          perIteration: 1,
        }),
        SPLIT,
        price,
        10,
      ),
    ).toBeNull();
  });
});

describe('the seed’s calibration (R11-P3-15)', () => {
  const entries = SET.entries;
  const runsOf = (places: readonly number[]) =>
    new Set(places.map((place) => entries[place]?.runId.value ?? ''));
  const originals = {
    uncorrected: runsOf([2, 3, 4, 5, 6, 7]),
    sentBack: runsOf([9, 10, 11, 12]),
  };
  const order = entries.map((each) => each.taskId);

  it('counts the tasks the seed replays, in its order, until it reached the calibration’s fewest decided ones', () => {
    expect(seedCalibrationTasks(order, entries, originals, 10)).toBe(13);
    expect(seedCalibrationTasks(order, entries, originals, 4)).toBe(6);
    expect(seedCalibrationTasks(order.slice(2), entries, originals, 4)).toBe(4);
  });

  it('counts none when the set has fewer decided ones than the calibration needs, as no calibration could read it', () => {
    expect(seedCalibrationTasks(order, entries, originals, 11)).toBeNull();
  });

  it('prices the runs a replay priced so far, in the search’s currency', () => {
    const costed = (amounts: readonly (number | null)[]) => ({
      entries: amounts.map((amount) => ({
        totalCost: amount === null ? null : usd(amount),
      })),
    });

    expect(
      replayRunPricesOf(costed([0.4, null, 0.5, 0.6]), 'USD'),
    ).toMatchObject({ p90: usd(0.6), runs: 3 });
    expect(replayRunPricesOf(costed([null]), 'USD')).toBeNull();
    expect(
      replayRunPricesOf(
        { entries: [{ totalCost: Money.of(1, 'EUR') }] },
        'USD',
      ),
    ).toBeNull();
  });
});

describe('the marks of a pattern’s claim (R11-P1-78)', () => {
  // Search 4c91781f: 30 tasks, each replayed 3 times by the seed, a 57 USD ceiling, a run about 0.134 USD and a session of its judge about 0.34 USD.
  const SPLIT_30 = HeldOutSplit.drawn({
    searchId: SearchId.of('search_1'),
    entries: aSet(30).entries,
    hash: sha256,
  });
  const ASKED = aBudget({
    ceiling: 57,
    iterations: 1,
    perIteration: 1,
    repeats: 1,
  });
  const PRICE: ConfigPrice = {
    kind: 'priced',
    perRun: usd(0.134),
    p90: usd(0.2),
    from: 'replay',
    judging: usd(0.34),
  };
  const kept = (claimMarks: number) =>
    judgedSearchBudget(ASKED, SPLIT_30, false, PRICE, claimMarks);
  const shortOf = (budget: typeof ASKED, claimMarks: number) =>
    searchShortfall({
      budget,
      split: SPLIT_30,
      calibrates: false,
      price: PRICE,
      calibrationTasks: null,
      patternTasks: 30,
      claimMarks,
    });
  // What the seed's runs and every judging of them cost, at three sessions a run.
  const seedSpend = (budget: typeof ASKED) => {
    const runs = Math.floor(
      budget.splitCeiling(SPLIT_30, false).seedReplay.amount / 0.134,
    );

    return runs * (0.134 + 3 * 0.34);
  };

  it('keeps three judging sessions for every run of a pattern search of 30 tasks, each replayed 3 times', () => {
    expect(SPLIT_30.runs * ASKED.seedRepeats).toBe(90);
    expect(kept(2).judgingPart).toEqual(
      judgingPartOf(
        usd(57),
        judgingShareOf({
          perRun: usd(0.134),
          perSession: usd(0.34),
          sessionsPerRun: 3,
          unjudged: ASKED.unjudgedShare,
        }),
      ),
    );
    expect(patternSeedJudging(usd(0.25), 6, false, 3, 2)).toEqual(usd(4.5));
  });

  it('refuses 4c91781f before its seed, naming a ceiling whose seed and all its judging fit, where it once planned a seed past its ceiling', () => {
    // Planning one session a run, its seed's runs judged three times took more than the whole ceiling.
    expect(shortOf(ASKED, 0)).toBeNull();
    expect(seedSpend(kept(0))).toBeGreaterThan(57);

    const short = present(shortOf(ASKED, 2));
    const raised = judgedSearchBudget(
      ASKED.withCeiling(short.needed),
      SPLIT_30,
      false,
      PRICE,
      2,
    );

    expect(short.needed.amount).toBeGreaterThan(57);
    expect(short.judging?.amount).toBeGreaterThan(short.needed.amount / 2);
    expect(shortOf(ASKED.withCeiling(short.needed), 2)).toBeNull();
    expect(seedSpend(raised)).toBeLessThanOrEqual(short.needed.amount);
    // At 57 USD the seed it would plan is smaller, and fits with its judging.
    expect(seedSpend(kept(2))).toBeLessThanOrEqual(57);
  });
});
