import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aReplay,
  BY,
  FINGERPRINT,
  later,
  measuresSpending,
  NOW,
  ranToEnd,
  runIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import {
  dispatchedInTurn,
  freeSlotsAmong,
  REPLAY_RUNS_AT_ONCE,
  replayRunsAtOnce,
  teamReplayRunsAtOnce,
} from '@replays/domain/services/replay-dispatch';
import { DispatchPool } from '@replays/domain/value-objects/dispatch-pool.vo';
import { EntryMeasures } from '@replays/domain/value-objects/entry-measures.vo';
import { MeteredUse } from '@replays/domain/value-objects/metered-use.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { MAX_CONCURRENCY } from '@replays/domain/value-objects/search-budget.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const NO_SEARCHES = () => 0;

const UNKNOWN = null;

const HOST_SLOTS = 12;

const SEARCH = SearchId.of('search_1');

describe('dispatchedInTurn', () => {
  it(`runs at most ${REPLAY_RUNS_AT_ONCE} of a team’s replay runs at once, the oldest replay first`, () => {
    const older = aReplay({ id: 'replay_a', count: 1 });
    const newer = aReplay({ id: 'replay_b', count: 3, at: later(1) });

    const changed = dispatchedInTurn(
      [newer, older],
      runIds(),
      NO_SEARCHES,
      UNKNOWN,
      new Date(),
    );

    expect(changed.map((each) => each.id.value)).toEqual([
      'replay_a',
      'replay_b',
    ]);
    expect(changed.flatMap((each) => each.occupying)).toHaveLength(
      REPLAY_RUNS_AT_ONCE,
    );
    expect(freeSlotsAmong(changed).length).toBe(0);
  });

  it('counts runs still in flight against the room, though their replay stopped, until Work says one never was queued', () => {
    const waiting = aReplay({ id: 'replay_b', count: 3, at: later(2) });
    const neverQueued = aReplay({ id: 'replay_a', count: 1 })
      .reserving(slots(1), runIds(), new Date())
      .stop(later(1), BY, 'search-ended');
    const stillRunning = aReplay({ id: 'replay_c', count: 1 })
      .reserving(slots(1), runIds(), new Date())
      .confirm(RunId.of('replay_run_0'), FINGERPRINT, later(1))
      .stop(later(2), BY, 'search-ended');

    expect(freeSlotsAmong([neverQueued, waiting]).length).toBe(
      REPLAY_RUNS_AT_ONCE - 1,
    );
    expect(
      freeSlotsAmong([
        neverQueued.cancel(RunId.of('replay_run_0'), later(2)),
        waiting,
      ]).length,
    ).toBe(REPLAY_RUNS_AT_ONCE);
    expect(freeSlotsAmong([stillRunning, waiting]).length).toBe(
      REPLAY_RUNS_AT_ONCE - 1,
    );
    expect(
      dispatchedInTurn(
        [stillRunning, waiting],
        runIds(),
        NO_SEARCHES,
        UNKNOWN,
        new Date(),
      ).flatMap((each) => each.occupying),
    ).toHaveLength(REPLAY_RUNS_AT_ONCE - 1);
  });

  it('hands out nothing when the team’s runners are taken', () => {
    const full = aReplay({ count: 5 }).reserving(
      slots(REPLAY_RUNS_AT_ONCE),
      runIds(),
      new Date(),
    );

    expect(
      dispatchedInTurn(
        [full, aReplay({ id: 'replay_b' })],
        runIds(),
        NO_SEARCHES,
        UNKNOWN,
        new Date(),
      ),
    ).toEqual([]);
  });

  it('runs a search’s replays at its own concurrency, beside the team’s replays', () => {
    const team = aReplay({ id: 'replay_team', count: 5 });
    const searched = aReplay({
      id: 'replay_search',
      count: 6,
      searchId: SEARCH,
      at: later(1),
    });

    const changed = dispatchedInTurn(
      [searched, team],
      runIds(),
      (id) => (id.equals(SEARCH) ? 4 : 0),
      UNKNOWN,
      new Date(),
    );
    const occupied = (id: string) =>
      changed.find((each) => each.id.value === id)?.occupying.length;

    expect(occupied('replay_team')).toBe(REPLAY_RUNS_AT_ONCE);
    expect(occupied('replay_search')).toBe(4);
  });

  it('counts a search’s runs in flight against its own concurrency only', () => {
    const searching = aReplay({
      id: 'replay_search',
      count: 6,
      searchId: SEARCH,
    }).reserving(slots(3), runIds(), new Date());
    const team = aReplay({ id: 'replay_team', count: 5, at: later(1) });

    const changed = dispatchedInTurn(
      [searching, team],
      runIds(),
      () => 4,
      UNKNOWN,
      new Date(),
    );

    expect(
      changed.find((each) => each.id.value === 'replay_search')?.occupying,
    ).toHaveLength(4);
    expect(
      changed.find((each) => each.id.value === 'replay_team')?.occupying,
    ).toHaveLength(REPLAY_RUNS_AT_ONCE);
  });

  it('hands a search no runs once it has no room, as when it has ended', () => {
    const searched = aReplay({ count: 3, searchId: SEARCH });

    expect(
      dispatchedInTurn([searched], runIds(), NO_SEARCHES, UNKNOWN, new Date()),
    ).toEqual([]);
  });
});

describe('replayRunsAtOnce', () => {
  it('takes half the runner slots for a team’s replays, from 2 up to what a search may take', () => {
    expect(replayRunsAtOnce(UNKNOWN)).toBe(REPLAY_RUNS_AT_ONCE);
    expect(replayRunsAtOnce(1)).toBe(REPLAY_RUNS_AT_ONCE);
    expect(replayRunsAtOnce(5)).toBe(2);
    expect(replayRunsAtOnce(HOST_SLOTS)).toBe(6);
    expect(replayRunsAtOnce(40)).toBe(MAX_CONCURRENCY);
  });
});

describe('teamReplayRunsAtOnce', () => {
  const inFlight = (count: number, searchId?: SearchId): Replay =>
    aReplay({ count, ...(searchId ? { searchId } : {}) }).reserving(
      slots(count),
      runIds(),
      NOW,
    );

  it('leaves a team what other teams’ replays outside a search leave of the workspace’s half, and never fewer than 2', () => {
    expect(teamReplayRunsAtOnce(HOST_SLOTS, [])).toBe(HOST_SLOTS / 2);
    expect(teamReplayRunsAtOnce(HOST_SLOTS, [inFlight(1)])).toBe(5);
    expect(teamReplayRunsAtOnce(HOST_SLOTS, [inFlight(2), inFlight(2)])).toBe(
      REPLAY_RUNS_AT_ONCE,
    );
    expect(teamReplayRunsAtOnce(UNKNOWN, [inFlight(2)])).toBe(
      REPLAY_RUNS_AT_ONCE,
    );
  });

  it('does not count a search’s replays, which take their own concurrency', () => {
    expect(teamReplayRunsAtOnce(HOST_SLOTS, [inFlight(3, SEARCH)])).toBe(
      HOST_SLOTS / 2,
    );
  });
});

describe('dispatchedInTurn with the workspace’s runner slots', () => {
  const pricedReplay = (
    id: string,
    ids: () => RunId,
    at: Date = NOW,
  ): Replay => {
    const reserved = aReplay({ id, count: 30, ceiling: 100, at }).reserving(
      slots(1),
      ids,
      NOW,
    );

    return ranToEnd(
      reserved,
      present(reserved.occupying[0]?.run),
      'completed',
      1,
    );
  };

  it('runs more than 2 of a priced calibration’s runs at once on 12 slots, and leaves half for live work', () => {
    const ids = runIds();
    const changed = dispatchedInTurn(
      [pricedReplay('replay_calibration', ids)],
      ids,
      NO_SEARCHES,
      HOST_SLOTS,
      NOW,
    );
    const inFlight = changed.flatMap((each) => each.occupying).length;

    expect(inFlight).toBeGreaterThan(REPLAY_RUNS_AT_ONCE);
    expect(inFlight).toBe(HOST_SLOTS / 2);
  });

  it('runs 2 at once when no host reports its slots, and before any of its runs is priced', () => {
    const calibration = aReplay({ count: 30, ceiling: 100 });

    for (const slotsKnown of [UNKNOWN, HOST_SLOTS]) {
      expect(
        dispatchedInTurn(
          [calibration],
          runIds(),
          NO_SEARCHES,
          slotsKnown,
          NOW,
        ).flatMap((each) => each.occupying),
      ).toHaveLength(REPLAY_RUNS_AT_ONCE);
    }
    expect(
      dispatchedInTurn(
        [pricedReplay('replay_1', runIds())],
        runIds(),
        NO_SEARCHES,
        UNKNOWN,
        NOW,
      ).flatMap((each) => each.occupying),
    ).toHaveLength(REPLAY_RUNS_AT_ONCE);
  });

  // Its runs that ended spent these, one after another.
  const spending = (
    spends: readonly (ModelSpent | EntryMeasures)[],
    input: { unpricedRate?: number; searchId?: SearchId } = {},
  ): { replay: Replay; ids: () => RunId } => {
    const ids = runIds();
    const replay = spends.reduce(
      (before, spent) => {
        const reserved = before.reserving(slots(1), ids, NOW);

        return ranToEnd(
          reserved,
          present(reserved.occupying[0]?.run),
          'completed',
          spent instanceof EntryMeasures ? spent : measuresSpending(spent),
        );
      },
      aReplay({ count: 30, ceiling: 100, ...input }),
    );

    return { replay, ids };
  };
  const outAfter = (
    spends: readonly (ModelSpent | EntryMeasures)[],
    input: { unpricedRate?: number; searchId?: SearchId } = {},
  ): number => {
    const { replay, ids } = spending(spends, input);

    return dispatchedInTurn([replay], ids, () => 4, HOST_SLOTS, NOW).flatMap(
      (each) => each.occupying,
    ).length;
  };

  it.each([
    ['that nobody could price', ModelSpent.of([], 1)],
    ['that spent nothing', ModelSpent.none()],
    ['that its harness says cost 0', ModelSpent.of([Money.of(0, 'USD')], 0)],
    ['in another currency', ModelSpent.of([Money.of(1, 'EUR')], 0)],
    [
      'with a price for a tool call alone',
      ModelSpent.of([Money.of(0.01, 'USD')], 1),
    ],
    [
      'whose harness says 0 for its model, though a tool call has a price',
      measuresSpending(
        ModelSpent.of([Money.of(0.01, 'USD')], 0),
        Money.of(0, 'USD'),
      ),
    ],
    [
      'whose harness told nothing before it died, though a tool call has a price',
      measuresSpending(
        ModelSpent.of([Money.of(0.01, 'USD')], 0),
        null,
        MeteredUse.of({
          calls: 1,
          inputTokens: 10,
          outputTokens: 10,
          cost: Money.of(0.01, 'USD'),
        }),
      ),
    ],
    [
      'priced in part in another currency',
      ModelSpent.of([Money.of(1, 'USD'), Money.of(1, 'EUR')], 0),
    ],
  ])(
    'still runs 2 at once after runs %s, however many, until one is priced',
    (_which, spent) => {
      expect(outAfter([spent])).toBe(REPLAY_RUNS_AT_ONCE);
      expect(outAfter([spent, spent, spent])).toBe(REPLAY_RUNS_AT_ONCE);
      expect(outAfter([spent, ModelSpent.of([Money.of(1, 'USD')], 0)])).toBe(
        HOST_SLOTS / 2,
      );
    },
  );

  it('runs more than 2 at once after a run that nobody could price where a rate is charged for it, but not after one that spent nothing', () => {
    expect(outAfter([ModelSpent.of([], 1)], { unpricedRate: 1 })).toBe(
      HOST_SLOTS / 2,
    );
    expect(outAfter([ModelSpent.none()], { unpricedRate: 1 })).toBe(
      REPLAY_RUNS_AT_ONCE,
    );
  });

  it('starts no more than 2 beside those already out, however often it looks, until a run is priced', () => {
    const { replay, ids } = spending([ModelSpent.of([], 1)]);
    const lookedAt = (before: Replay): Replay =>
      dispatchedInTurn([before], ids, NO_SEARCHES, HOST_SLOTS, NOW)[0] ??
      before;

    expect(lookedAt(replay.reserving([0], ids, NOW)).occupying).toHaveLength(
      REPLAY_RUNS_AT_ONCE,
    );
    expect(lookedAt(lookedAt(replay)).occupying).toHaveLength(
      REPLAY_RUNS_AT_ONCE,
    );
  });

  it('holds no replay of a search to 2, whatever its runs spent', () => {
    expect(
      outAfter([ModelSpent.none()], { unpricedRate: 1, searchId: SEARCH }),
    ).toBe(4);
  });

  it('shares the room among a team’s replays, and adds only what is left beside runs in flight', () => {
    const ids = runIds();
    const older = aReplay({ id: 'replay_a', count: 30 });
    const newer = pricedReplay('replay_b', ids, later(1));

    const changed = dispatchedInTurn(
      [newer, older],
      ids,
      NO_SEARCHES,
      HOST_SLOTS,
      NOW,
    );
    const occupied = (id: string) =>
      changed.find((each) => each.id.value === id)?.occupying.length;

    expect(occupied('replay_a')).toBe(REPLAY_RUNS_AT_ONCE);
    expect(occupied('replay_b')).toBe(HOST_SLOTS / 2 - REPLAY_RUNS_AT_ONCE);
    expect(
      dispatchedInTurn(changed, ids, NO_SEARCHES, HOST_SLOTS, NOW),
    ).toEqual([]);
  });

  it('takes only what other teams’ calibrations leave of the workspace’s half', () => {
    const ids = runIds();
    const otherTeam = aReplay({ id: 'replay_other', count: 3 }).reserving(
      slots(3),
      runIds(),
      NOW,
    );

    expect(
      dispatchedInTurn(
        [pricedReplay('replay_calibration', ids)],
        ids,
        NO_SEARCHES,
        HOST_SLOTS,
        NOW,
        [otherTeam],
      ).flatMap((each) => each.occupying),
    ).toHaveLength(HOST_SLOTS / 2 - 3);
  });

  it('keeps a search’s replays at its own concurrency, whatever the slots', () => {
    const searched = aReplay({ count: 30, searchId: SEARCH });

    expect(
      dispatchedInTurn(
        [searched],
        runIds(),
        () => 4,
        HOST_SLOTS,
        new Date(),
      ).flatMap((each) => each.occupying),
    ).toHaveLength(4);
  });

  it('still keeps a replay’s runs in flight within its ceiling, at the mean cost of its runs so far', () => {
    const ids = runIds();
    const priced = ranToEnd(
      aReplay({ count: 30, ceiling: 4.5 }).reserving(slots(1), ids, NOW),
      RunId.of('replay_run_0'),
      'completed',
      1,
    );

    expect(
      dispatchedInTurn([priced], ids, NO_SEARCHES, HOST_SLOTS, NOW).flatMap(
        (each) => each.occupying,
      ),
    ).toHaveLength(3);
  });
});

describe('Replay.dispatchPool', () => {
  it('puts a search’s replays in the search’s pool and others in the team’s', () => {
    const searched = aReplay({ id: 'replay_a', searchId: SEARCH });
    const other = aReplay({ id: 'replay_b', searchId: SEARCH });
    const team = aReplay({ id: 'replay_c' });

    expect(searched.dispatchPool.equals(other.dispatchPool)).toBe(true);
    expect(searched.dispatchPool.equals(team.dispatchPool)).toBe(false);
    expect(searched.dispatchPool).toEqual(DispatchPool.ofSearch(SEARCH));
    expect(team.dispatchPool).toEqual(DispatchPool.ofTeam(team.teamId));
  });
});

describe('freeSlotsAmong', () => {
  it('names the slots no run is in, as many as there is room for', () => {
    const one = aReplay({ id: 'replay_a', count: 1 }).reserving(
      slots(1),
      runIds(),
      NOW,
    );
    const inTheSameSlot = aReplay({ id: 'replay_b', count: 1 }).reserving(
      slots(1),
      runIds(),
      NOW,
    );

    expect(freeSlotsAmong([one], 4)).toEqual([1, 2, 3]);
    expect(freeSlotsAmong([one, inTheSameSlot], 4)).toEqual([1, 2]);
  });
});

describe('the turn of a replay', () => {
  it('comes by when it started, and by its id when two started together', () => {
    const first = (...replays: readonly Replay[]) =>
      dispatchedInTurn(replays, runIds(), NO_SEARCHES, UNKNOWN, NOW)[0]?.id
        .value;
    const a = aReplay({ id: 'replay_a', count: 5 });
    const b = aReplay({ id: 'replay_b', count: 5 });
    const aLater = aReplay({ id: 'replay_a', count: 5, at: later(1) });

    expect(first(a, b)).toBe('replay_a');
    expect(first(b, a)).toBe('replay_a');
    expect(first(aLater, b)).toBe('replay_b');
    expect(first(b, aLater)).toBe('replay_b');
  });
});
