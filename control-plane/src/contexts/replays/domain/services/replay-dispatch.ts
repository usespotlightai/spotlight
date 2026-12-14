import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { MAX_CONCURRENCY } from '@replays/domain/value-objects/search-budget.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// The fewest replay runs a team's replays outside a search take at once, and all they take when the workspace's runner capacity is unknown.
export const REPLAY_RUNS_AT_ONCE = 2;

// A team's replays outside a search, such as calibrations, take half the workspace's runner slots and leave the rest to live work (R11-P3-56).
// They never take more than a search may, and each replay's ceiling bounds its runs in flight once one of its runs is priced.
export const replayRunsAtOnce = (hostCapacity: number | null): number =>
  hostCapacity === null
    ? REPLAY_RUNS_AT_ONCE
    : Math.min(
        MAX_CONCURRENCY,
        Math.max(REPLAY_RUNS_AT_ONCE, Math.floor(hostCapacity / 2)),
      );

const inTurn = (one: Replay, other: Replay): number =>
  one.startedAt.getTime() - other.startedAt.getTime() ||
  (one.id.value < other.id.value ? -1 : one.id.value > other.id.value ? 1 : 0);

export const freeSlotsAmong = (
  replays: readonly Replay[],
  atOnce = REPLAY_RUNS_AT_ONCE,
): readonly number[] => {
  const occupying = replays.flatMap((each) => each.occupying);
  const taken = new Set(occupying.map((each) => each.slot));
  const room = Math.max(0, atOnce - occupying.length);

  return Array.from({ length: atOnce }, (_, slot) => slot)
    .filter((slot) => !taken.has(slot))
    .slice(0, room);
};

// Until one of its runs is priced its ceiling bounds none in flight, so a team's replay then takes only the fewest at once, as its start cost counts.
const offeredTo = (
  replay: Replay,
  slots: readonly number[],
): readonly number[] =>
  replay.searchId || replay.measuredRuns > 0
    ? slots
    : slots.slice(
        0,
        Math.max(0, REPLAY_RUNS_AT_ONCE - replay.occupying.length),
      );

export const dispatchedInTurn = (
  replays: readonly Replay[],
  runIds: () => RunId,
  concurrencyOf: (searchId: SearchId) => number,
  hostCapacity: number | null,
  now: Date,
): readonly Replay[] => {
  const teamRunsAtOnce = replayRunsAtOnce(hostCapacity);
  const free = new Map<string, number[]>();

  for (const replay of replays) {
    const pool = replay.dispatchPool;

    if (!free.has(pool.value)) {
      free.set(pool.value, [
        ...freeSlotsAmong(
          replays.filter((each) => each.dispatchPool.equals(pool)),
          replay.searchId ? concurrencyOf(replay.searchId) : teamRunsAtOnce,
        ),
      ]);
    }
  }

  const changed: Replay[] = [];

  for (const replay of [...replays].sort(inTurn)) {
    const slots = free.get(replay.dispatchPool.value) ?? [];

    if (slots.length === 0) {
      continue;
    }

    const reserved = replay.reserving(offeredTo(replay, slots), runIds, now);

    if (reserved !== replay) {
      const taken = reserved.occupying.length - replay.occupying.length;

      free.set(replay.dispatchPool.value, slots.slice(taken));
      changed.push(reserved);
    }
  }

  return changed;
};
