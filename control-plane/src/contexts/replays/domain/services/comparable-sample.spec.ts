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
  calibrationShortfall,
  comparableShortfall,
  observedCostPerRun,
} from '@replays/domain/services/comparable-sample';
import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { describe, expect, it } from 'vitest';

const SET = aSet(20);

const SPLIT = HeldOutSplit.drawn({
  searchId: SearchId.of('search_1'),
  entries: SET.entries,
  hash: sha256,
});

const usd = (amount: number) => Money.of(amount, 'USD');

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
      id: ReplayId.of('replay_cut'),
      set: SET.snapshot,
      candidate: candidateOf('live', 'candidate_live').asReplayed,
      baseline: true,
      ceiling: Money.ceiling(100, 'USD'),
      at: later(120_000),
      by: BY,
    }).reserving(slots(1), runIds());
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
});

describe('comparableShortfall', () => {
  it('says nothing when the seed’s share and the ceiling afford enough paired tasks', () => {
    expect(
      comparableShortfall(aBudget({ ceiling: 100 }), SPLIT, false, usd(0.3)),
    ).toBeNull();
    expect(
      comparableShortfall(aBudget({ ceiling: 1 }), SPLIT, false, null),
    ).toBeNull();
  });

  it('names the ceiling a minimal comparison needs when the live config costs too much a run', () => {
    const budget = aBudget({ ceiling: 10, iterations: 1 });
    const shortfall = comparableShortfall(budget, SPLIT, false, usd(3));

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
        usd(3),
      ),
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

    expect(comparableShortfall(budget, split, true, usd(0.15))).toBeNull();
    expect(comparableShortfall(budget, split, true, usd(0.4))).toMatchObject({
      tasks: MIN_PAIRED_TASKS,
    });
  });
});

describe('calibrationShortfall', () => {
  // tp-d Implementation (DOP-41): 20 tasks, a $10 search ceiling, and replays that cost about $2.08 a run.
  const budget = aBudget({ ceiling: 10, iterations: 3, perIteration: 2 });

  it('says nothing when the seed’s share pays for the fewest paired tasks, or no replay priced the live config yet', () => {
    expect(calibrationShortfall(budget, SPLIT, usd(0.13), 10)).toBeNull();
    expect(calibrationShortfall(budget, SPLIT, null, 10)).toBeNull();
  });

  it('names the search ceiling whose seed share replays the fewest tasks twice, and takes that ceiling', () => {
    const shortfall = calibrationShortfall(budget, SPLIT, usd(2.08), 10);

    expect(shortfall).toMatchObject({
      purpose: 'calibration',
      perRun: usd(2.08),
      ceiling: Money.ceiling(10, 'USD'),
      tasks: 10,
    });
    expect(present(shortfall).needed.amount).toBeGreaterThan(
      calibrationCost(usd(2.08), 10).amount,
    );
    expect(
      calibrationShortfall(
        aBudget({
          ceiling: present(shortfall).needed.amount,
          iterations: 3,
          perIteration: 2,
        }),
        SPLIT,
        usd(2.08),
        10,
      ),
    ).toBeNull();
  });

  it('prices both repeats of each task, whatever the search’s own repeats', () => {
    expect(calibrationCost(usd(0.5), 10)).toEqual(usd(10));
  });
});
