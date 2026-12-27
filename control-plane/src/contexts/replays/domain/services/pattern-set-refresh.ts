import {
  REPLAY_SET_SIZE,
  type Replayable,
  type ReplaySet,
  type ReplaySetChanges,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { newestOfEachTask } from '@replays/domain/services/balancing-picks';
import { originalOutcomeOf } from '@replays/domain/services/composition';
import {
  type Originals,
  type RefreshChanges,
  oldestOfCommonest,
  pickableRuns,
  refreshOf,
  type StationRuns,
} from '@replays/domain/services/replay-set-refresh';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// A pattern's tasks take at most half the set, so its other tasks still give the base rate and the success guard.
export const MOST_PATTERN_ENTRIES = REPLAY_SET_SIZE / 2;

// How far back a search for a pattern looks for runs of its tasks.
export const PATTERN_TASKS_PICKED_FROM = 500;

// A run the set took in this recently is not given up for a pattern's runs: two patterns' searches at a station, each asked again when the set changes, would otherwise take each other's runs out in turn.
const PATTERN_ROOM_HELD_MS = 15 * 60 * 1_000;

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

// The entries a pattern's refresh may give up, oldest first: those the set has held a while, else, in a set it filled lately, the runs of that fill.
const givable = <T extends { readonly addedAt: Date; readonly endedAt: Date }>(
  others: readonly T[],
  at: Date,
): readonly T[] => {
  const settled = others.filter(
    (each) => at.getTime() - each.addedAt.getTime() >= PATTERN_ROOM_HELD_MS,
  );
  const filled = Math.min(...others.map((each) => each.addedAt.getTime()));
  const pool =
    settled.length > 0
      ? settled
      : others.filter((each) => each.addedAt.getTime() === filled);

  return [...pool].sort(
    (one, other) => one.endedAt.getTime() - other.endedAt.getTime(),
  );
};

interface PatternRefresh {
  readonly set: ReplaySet;
  // The plain refresh's changes, and the runs it picked from.
  readonly changes: RefreshChanges;
  readonly runs: StationRuns;
  readonly newestFirst: readonly Replayable[];
  readonly tasks: readonly TaskId[];
  readonly taskCaused: ReadonlySet<string>;
  readonly originals: Originals;
  readonly at: Date;
}

// The runs of the pattern's tasks a refresh may take in, whether or not the set has room, newest first.
const pickablePatternRuns = (
  input: Omit<PatternRefresh, 'changes' | 'runs'>,
): ReturnType<typeof pickableRuns> => {
  const wanted = new Set(input.tasks.map((each) => each.value));

  return pickableRuns(
    input.set,
    input.newestFirst,
    input.originals,
    input.at,
    input.taskCaused,
  ).filter((each) => wanted.has(each.task));
};

// Those of the pattern's tasks with a run the set may take in, whether or not it has room.
export const replayablePatternTasks = (
  input: Omit<PatternRefresh, 'changes' | 'runs'>,
): readonly TaskId[] => {
  const replayable = new Set(
    pickablePatternRuns(input).map((each) => each.task),
  );

  return input.tasks.filter((each) => replayable.has(each.value));
};

// Why a set holds none of a pattern's tasks: none has a run it may take in, no refresh got to take one in, or a refresh found no room.
export type PatternTasksLack =
  | 'unreplayable'
  | 'not-refreshed'
  | 'without-room';

export const patternTasksLackOf = (input: {
  readonly replayable: readonly TaskId[];
  readonly refreshed: boolean;
}): PatternTasksLack => {
  if (input.replayable.length === 0) {
    return 'unreplayable';
  }

  return input.refreshed ? 'without-room' : 'not-refreshed';
};

/**
 * A refresh that also brings in a run of each of the pattern's tasks the set
 * lacks, newest first, so its seed replays them. It makes room by leaving out
 * runs the refresh would add for other tasks, then the other tasks' entries a
 * full set gives up first: the oldest of the outcome it holds most of. A plain
 * refresh trades by that rule too, and the pattern takes in only as many runs
 * as a plain refresh right after would keep, so the two never undo each other.
 * It never takes room from a run the set took in lately, which may be another
 * pattern's, so two patterns' searches never take each other's runs out in turn.
 */
export const withPatternTasks = (input: PatternRefresh): ReplaySetChanges => {
  const { set, changes, originals } = input;
  const wanted = new Set(input.tasks.map((each) => each.value));
  const removing = new Set(changes.remove.map((each) => each.value));
  const kept = set.entries.filter((each) => !removing.has(each.runId.value));
  const present = [
    ...kept.map((each) => each.taskId.value),
    ...changes.add.flatMap((each) => (each.taskId ? [each.taskId.value] : [])),
  ];
  const already = present.filter((each) => wanted.has(each)).length;
  const picks = newestOfEachTask(pickablePatternRuns(input), present)
    .slice(0, Math.max(0, MOST_PATTERN_ENTRIES - already))
    .map((each) => each.run);

  // Fewer of the pattern's runs, newest first, until a plain refresh right after would give none of them up again.
  for (let taken = picks.length; taken > 0; taken -= 1) {
    const taking = withPicks(input, picks.slice(0, taken));
    const next = set.refresh(taking, input.at, SetUsers.none());
    const again = refreshOf(
      next,
      input.runs,
      // Every pin was made readable by this refresh.
      { ...originals, unresolved: new Set() },
      input.at,
      input.taskCaused,
    );
    const givenBack = next.entries.some(
      (each) =>
        wanted.has(each.taskId.value) &&
        again.remove.some((run) => run.equals(each.runId)),
    );

    if (!givenBack) {
      return taking;
    }
  }

  return changes;
};

// How many refreshes ahead `takeablePatternTasks` looks. A set settles in a few, as each changes the mix of outcomes the next evens out; the limit only makes sure that it answers.
const REFRESHES_AHEAD = 10;

// Those of the pattern's tasks the set lacks that refreshes to come would bring in, with the runs known now: one after another until none changes the set, each late enough that no run the one before took in still holds its room. Real refreshes come sooner than that, so in rare cases the set settles otherwise.
export const takeablePatternTasks = (
  input: Omit<PatternRefresh, 'changes'>,
): readonly TaskId[] => {
  let { set, at, originals } = input;

  for (let ahead = 0; ahead < REFRESHES_AHEAD; ahead += 1) {
    at = new Date(at.getTime() + PATTERN_ROOM_HELD_MS);

    const { add, remove, references } = withPatternTasks({
      ...input,
      set,
      originals,
      changes: refreshOf(set, input.runs, originals, at, input.taskCaused),
      at,
    });

    if (add.length === 0 && remove.length === 0) {
      break;
    }

    set = set.refresh({ add, remove, references }, at, SetUsers.none());
    // Every pin was made readable by this refresh.
    originals = { ...originals, unresolved: new Set() };
  }

  const holds = (held: ReplaySet, task: TaskId): boolean =>
    held.entries.some((each) => each.taskId.equals(task));

  return input.tasks.filter(
    (task) => holds(set, task) && !holds(input.set, task),
  );
};

// The refresh with these of the pattern's runs taken in, and the room made for them.
const withPicks = (
  input: PatternRefresh,
  picks: readonly Replayable[],
): ReplaySetChanges => {
  const { set, changes } = input;
  const outcomeOf = (run: { readonly runId: { readonly value: string } }) =>
    originalOutcomeOf(input.originals.outcomes, run.runId.value);
  const wanted = new Set(input.tasks.map((each) => each.value));
  const removing = new Set(changes.remove.map((each) => each.value));
  const kept = set.entries.filter((each) => !removing.has(each.runId.value));
  const add = [...changes.add];
  const remove = [...changes.remove];
  const others = givable(
    kept.filter((each) => !wanted.has(each.taskId.value)),
    input.at,
  ).map((each) => ({
    runId: each.runId,
    endedAt: each.endedAt,
    outcome: outcomeOf(each),
  }));
  let room = REPLAY_SET_SIZE - kept.length - add.length;

  while (room < picks.length) {
    const unwanted = lastIndexOf(
      add,
      // One the refresh only pins again is a run the set holds.
      (each) =>
        !changes.repinned.some((run) => run.equals(each.runId)) &&
        (each.taskId === null || !wanted.has(each.taskId.value)),
    );

    if (unwanted >= 0) {
      add.splice(unwanted, 1);
      room += 1;
      continue;
    }

    // The set as it would stand with all the picks in, without what it gave up.
    const staying = [
      ...kept
        .filter((each) => !remove.some((run) => run.equals(each.runId)))
        .map(outcomeOf),
      ...add.map(outcomeOf),
      ...picks.map(outcomeOf),
    ];
    const given = oldestOfCommonest(
      others,
      (outcome) => staying.filter((each) => each === outcome).length,
    );

    if (!given) {
      break;
    }

    others.splice(others.indexOf(given), 1);
    remove.push(given.runId);
    room += 1;
  }

  return {
    add: [...add, ...picks.slice(0, room)],
    remove,
    references: changes.references,
  };
};
