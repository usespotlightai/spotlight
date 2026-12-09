import {
  REPLAY_SET_SIZE,
  type Replayable,
  type ReplaySet,
  type ReplaySetChanges,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { newestOfEachTask } from '@replays/domain/services/balancing-picks';
import { KEPT_RUN_MAX_AGE_MS } from '@replays/domain/services/replay-set-refresh';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// A pattern's tasks take at most half the set, so its other tasks still give the base rate and the success guard.
export const MOST_PATTERN_ENTRIES = REPLAY_SET_SIZE / 2;

// How far back a search for a pattern looks for runs of its tasks.
export const PATTERN_TASKS_PICKED_FROM = 500;

const lastIndexOf = <T>(
  items: readonly T[],
  matches: (item: T) => boolean,
): number => {
  for (let at = items.length - 1; at >= 0; at -= 1) {
    if (matches(items[at])) {
      return at;
    }
  }

  return -1;
};

/**
 * A refresh that also brings in a run of each of the pattern's tasks the set
 * lacks, newest first, so its seed replays them. It makes room by leaving out
 * runs the refresh would add for other tasks, then the oldest of the other
 * tasks' entries.
 */
export const withPatternTasks = (input: {
  readonly set: ReplaySet;
  readonly changes: ReplaySetChanges;
  readonly newestFirst: readonly Replayable[];
  readonly tasks: readonly TaskId[];
  readonly taskCaused: ReadonlySet<string>;
  readonly firstRuns: ReadonlySet<string>;
  readonly at: Date;
}): ReplaySetChanges => {
  const { set, changes } = input;
  const wanted = new Set(input.tasks.map((each) => each.value));
  const removing = new Set(changes.remove.map((each) => each.value));
  const kept = set.entries.filter((each) => !removing.has(each.runId.value));
  const present = [
    ...kept.map((each) => each.taskId.value),
    ...changes.add.flatMap((each) => (each.taskId ? [each.taskId.value] : [])),
  ];
  const already = present.filter((each) => wanted.has(each)).length;
  const picks = newestOfEachTask(
    input.newestFirst.flatMap((run) =>
      run.unreplayableReason === null &&
      run.taskId !== null &&
      wanted.has(run.taskId.value) &&
      !set.wasDropped(run.runId) &&
      input.firstRuns.has(run.runId.value) &&
      changes.references.has(run.runId.value) &&
      (run.stationId?.equals(set.station.stationId) ?? false) &&
      !input.taskCaused.has(run.taskId.value) &&
      input.at.getTime() - run.endedAt.getTime() <= KEPT_RUN_MAX_AGE_MS
        ? [{ run, task: run.taskId.value }]
        : [],
    ),
    present,
  ).slice(0, Math.max(0, MOST_PATTERN_ENTRIES - already));

  if (picks.length === 0) {
    return changes;
  }

  const add = [...changes.add];
  const remove = [...changes.remove];
  const others = kept
    .filter((each) => !wanted.has(each.taskId.value))
    .sort((one, other) => one.endedAt.getTime() - other.endedAt.getTime());
  let room = REPLAY_SET_SIZE - kept.length - add.length;

  while (room < picks.length) {
    const unwanted = lastIndexOf(
      add,
      (each) => each.taskId === null || !wanted.has(each.taskId.value),
    );
    const oldest = unwanted >= 0 ? undefined : others.shift();

    if (unwanted >= 0) {
      add.splice(unwanted, 1);
    } else if (oldest) {
      remove.push(oldest.runId);
    } else {
      break;
    }
    room += 1;
  }

  return {
    add: [...add, ...picks.slice(0, room).map((each) => each.run)],
    remove,
    references: changes.references,
  };
};
