// What the oracles of a station's replay set share: runs that ended at the station, and a set that holds some of them.
import {
  type Replayable,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { STATION } from '@replays/domain/replays.fake-spec';
import { acceptedOf } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import type { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const MINUTE_MS = 60 * 1_000;
export const DAY_MS = 24 * 60 * MINUTE_MS;

export interface EndedRun {
  readonly name: string;
  readonly endedAt: Date;
}

// Each run worked a task of its own, unless it names one.
export const taskOf = (name: string): TaskId => TaskId.of(`task_of_${name}`);

export const replayable = (
  { name, endedAt }: EndedRun,
  over: Partial<Replayable> = {},
): Replayable => ({
  runId: RunId.of(name),
  taskId: taskOf(name),
  stationId: STATION.stationId,
  unreplayableReason: null,
  reason: null,
  endedAt,
  ...over,
});

export const newestFirst = <T extends { readonly endedAt: Date }>(
  runs: readonly T[],
): readonly T[] =>
  [...runs].sort(
    (one, other) => other.endedAt.getTime() - one.endedAt.getTime(),
  );

export const entryOf = (
  { name, endedAt }: EndedRun,
  addedAt: Date,
  reference: AcceptedReference = acceptedOf(RunId.of(name)),
): ReplaySetEntry =>
  ReplaySetEntry.of({
    runId: RunId.of(name),
    taskId: taskOf(name),
    endedAt,
    addedAt,
    reference,
  });

export const aSetWith = (
  entries: readonly ReplaySetEntry[],
  createdAt: Date,
): ReplaySet =>
  ReplaySet.rehydrate({
    id: ReplaySetId.of('set_1'),
    station: STATION,
    entries,
    createdAt,
    refreshedAt: null,
    lastRefresh: null,
    failedRefreshes: null,
    stationGoneAt: null,
    dropped: [],
    version: 0,
  });

export const heldBy = (set: ReplaySet): readonly string[] =>
  set.runs.map((each) => each.value);

export const referencesOf = (
  names: readonly string[],
): ReadonlyMap<string, AcceptedReference> =>
  new Map(names.map((name) => [name, acceptedOf(RunId.of(name))]));
