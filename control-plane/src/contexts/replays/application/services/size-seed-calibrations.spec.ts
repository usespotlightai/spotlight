import { TRANSACTION } from '@replays/application/services/replays.fake-spec';
import { SizeSeedCalibrations } from '@replays/application/services/size-seed-calibrations.service';
import type { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import { aSearch, aSet } from '@replays/domain/replays.fake-spec';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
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
  const replay = partial<Replay>({
    id: SEED,
    searchId: searchOf().id,
    calibration: true,
    isDispatching: dispatching,
    entries: costs.map((amount) =>
      partial<Replay['entries'][number]>({ totalCost: usd(amount) }),
    ),
    raisedTo: (ceiling: Money): Replay => {
      raised.push(ceiling);

      return replay;
    },
  });

  return { replay, raised };
};

const sizing = (search: Search, replay: Replay) => {
  const saved: Search[] = [];
  const service = new SizeSeedCalibrations(
    partial<SearchRepository>({
      locked: async () => search,
      save: async (each: Search) => {
        saved.push(each);
      },
    }),
    partial<ReplayRepository>({
      find: async () => replay,
      save: async () => {},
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
  );

  return { service, saved };
};

const concluded = new ReplayEntryConcluded(
  SEED,
  SET.workspaceId,
  SET.id,
  RunId.of('replay_run_1'),
);

describe('sizing a calibrating seed to its calibration (R11-P3-15)', () => {
  it('raises the seed past its share once its own runs price the calibration above it', async () => {
    const search = searchOf();
    const { replay, raised } = seedOf([0.45, 0.52, 0.53, 0.58, 0.47, 0.5]);
    const { service, saved } = sizing(search, replay);

    await service.entryConcluded(concluded);

    expect(raised).toHaveLength(1);
    expect(raised[0]?.amount).toBeGreaterThan(
      search.ceilingSplit.seedReplay.amount,
    );
    expect(saved[0]?.plannedReplay(SEED, null)?.ceiling).toEqual(raised[0]);
  });

  it('leaves a seed whose share pays for its calibration, one that stopped, and the seed of a search that does not calibrate', async () => {
    const cheap = seedOf([0.1, 0.1, 0.1, 0.1]);
    const stopped = seedOf([0.5, 0.5, 0.5, 0.5], false);
    const plain = seedOf([0.5, 0.5, 0.5, 0.5]);

    await sizing(searchOf(), cheap.replay).service.entryConcluded(concluded);
    await sizing(searchOf(), stopped.replay).service.entryConcluded(concluded);
    await sizing(searchOf(false), plain.replay).service.entryConcluded(
      concluded,
    );

    expect([cheap.raised, stopped.raised, plain.raised]).toEqual([[], [], []]);
  });
});
