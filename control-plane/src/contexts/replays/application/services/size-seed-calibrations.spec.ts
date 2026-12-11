import {
  CLOCK,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { SizeSeedCalibrations } from '@replays/application/services/size-seed-calibrations.service';
import type { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import { ReplayVersionConflictError } from '@replays/domain/exceptions/replay-version-conflict.error';
import { aSearch, aSet } from '@replays/domain/replays.fake-spec';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { calibrationCost } from '@replays/domain/services/comparable-sample';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const SEED = ReplayId.of('replay_seed');

const usd = (amount: number) => Money.of(amount, 'USD');

// r11-a Implementation (R11-P3-15): 28 tasks, a $29 search ceiling, live runs priced at $0.28 and replays at about $0.53.
const SET = aSet(28);

const searchOf = (calibrates = true): Search =>
  aSearch({
    set: SET,
    calibrates,
    budget: SearchBudget.automatic({
      ceiling: Money.ceiling(29, 'USD'),
      iterations: 1,
      repeats: null,
    }),
  });

const seedOf = (costs: readonly number[], dispatching = true) => {
  const raised: Money[] = [];
  const replay: Replay = partial<Replay>({
    id: SEED,
    searchId: searchOf().id,
    calibration: true,
    isDispatching: dispatching,
    taskOrder: SET.entries.map((each) => each.taskId),
    entries: costs.map((amount) =>
      partial<Replay['entries'][number]>({ totalCost: usd(amount) }),
    ),
    raisedTo: (ceiling: Money): Replay => {
      if (!dispatching) {
        return replay;
      }

      raised.push(ceiling);

      return partial<Replay>({ ...replay, id: SEED });
    },
  });

  return { replay, raised };
};

const sizing = (search: Search, replay: Replay, conflicts = 0) => {
  const saved: Search[] = [];
  const replaysSaved: Replay[] = [];
  let left = conflicts;
  const service = new SizeSeedCalibrations(
    partial<SearchRepository>({
      locked: async () => search,
      save: async (each: Search) => {
        saved.push(each);
      },
    }),
    partial<ReplayRepository>({
      find: async () => replay,
      save: async (each: Replay) => {
        if (left > 0) {
          left -= 1;
          throw new ReplayVersionConflictError(SEED.value);
        }

        replaysSaved.push(each);
      },
    }),
    partial<ReplaySetRepository>({ find: async () => SET }),
    partial<UncorrectedRuns>({
      among: async (runs: readonly RunId[]) => ({
        firstRuns: new Set(runs.map((each) => each.value)),
        uncorrected: new Set(runs.slice(0, 12).map((each) => each.value)),
        sentBack: new Set(runs.slice(12, 16).map((each) => each.value)),
      }),
    }),
    { minTasks: 10 },
    TRANSACTION,
    CLOCK,
  );

  return { service, saved, replaysSaved };
};

const concluded = new ReplayEntryConcluded(
  SEED,
  SET.workspaceId,
  SET.id,
  RunId.of('replay_run_1'),
);

describe('sizing a calibrating seed to its calibration (R11-P3-15)', () => {
  it('raises the seed past its share to its calibration, its tasks up to the tenth decided one, once its own runs price it above that', async () => {
    const search = searchOf();
    const costs = [0.45, 0.52, 0.53, 0.58, 0.47, 0.5];
    const { replay, raised } = seedOf(costs);
    const { service, saved, replaysSaved } = sizing(search, replay);

    await service.entryConcluded(concluded);

    const p90 = usd(0.58);
    const expected = calibrationCost({ p90 }, 10, search.budget.concurrency);
    const share = search.ceilingSplit.seedCalibration;
    const ceiling = expected.isWithin(share) ? expected : share;

    expect(raised).toEqual([ceiling]);
    expect(ceiling.amount).toBeGreaterThan(
      search.ceilingSplit.seedReplay.amount,
    );
    expect(saved.map((each) => each.seedCeiling)).toEqual([ceiling]);
    expect(replaysSaved).toHaveLength(1);
  });

  it('tries again when another writer saved the seed first', async () => {
    const { replay, raised } = seedOf([0.45, 0.52, 0.53, 0.58, 0.47, 0.5]);
    const { service, replaysSaved } = sizing(searchOf(), replay, 1);

    await service.entryConcluded(concluded);

    expect(raised).toHaveLength(2);
    expect(replaysSaved).toHaveLength(1);
  });

  it('saves nothing for a seed whose share pays for its calibration, one that stopped, or the seed of a search that does not calibrate', async () => {
    const cheap = seedOf([0.1, 0.1, 0.1, 0.1]);
    const stopped = seedOf([0.5, 0.5, 0.5, 0.5], false);
    const plain = seedOf([0.5, 0.5, 0.5, 0.5]);
    const runs = [
      sizing(searchOf(), cheap.replay),
      sizing(searchOf(), stopped.replay),
      sizing(searchOf(false), plain.replay),
    ];

    await runs[0]?.service.entryConcluded(concluded);
    await runs[1]?.service.entryConcluded(concluded);
    await runs[2]?.service.entryConcluded(concluded);

    expect([cheap.raised, stopped.raised, plain.raised]).toEqual([[], [], []]);
    expect(runs.map((each) => [each.saved, each.replaysSaved])).toEqual([
      [[], []],
      [[], []],
      [[], []],
    ]);
  });
});
