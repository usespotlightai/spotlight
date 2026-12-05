import type {
  PatternAim,
  PatternReproduction,
} from '@replays/domain/value-objects/pattern-aim.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// The first repeats of each task run as a pair, so the pattern can be told from them.
const REPRODUCED_ON_REPEATS = 2;

// Whether the seed replayed every pair of the pattern's tasks it holds: then whether it reproduces the pattern is known, before the rest of the seed runs.
export const patternTasksReplayed = (
  aim: PatternAim,
  entries: readonly {
    readonly taskId: TaskId;
    readonly repeat: number;
    readonly hasEnded: boolean;
  }[],
): boolean => {
  const pairs = entries.filter(
    (each) =>
      aim.isPatternTask(each.taskId) && each.repeat <= REPRODUCED_ON_REPEATS,
  );

  // A seed without the pattern's tasks tells only once it ended.
  return pairs.length > 0 && pairs.every((each) => each.hasEnded);
};

// A replay run scored on the pattern's signal; one that left nothing to tell is left out.
export interface SignalledRun {
  readonly taskId: TaskId;
  readonly shown: boolean;
}

// heldOut: the other tasks a station-wide pattern's gate (a) may count, left out of the base rate so the same runs do not both call it station-wide and gate its fix.
export const reproductionOf = (
  aim: PatternAim,
  seed: readonly SignalledRun[],
  heldOut: readonly TaskId[],
): PatternReproduction => {
  const own = seed.filter((each) => aim.isPatternTask(each.taskId));
  const other = seed.filter(
    (each) =>
      !aim.isPatternTask(each.taskId) &&
      !heldOut.some((task) => task.equals(each.taskId)),
  );

  return {
    tasks: new Set(own.map((each) => each.taskId.value)).size,
    shown: own.filter((each) => each.shown).length,
    scored: own.length,
    otherShown: other.filter((each) => each.shown).length,
    otherScored: other.length,
    otherTasks: new Set(other.map((each) => each.taskId.value)).size,
  };
};

// The pattern's tasks both sides replayed, and on how many of them each showed it in at least half its replays.
export interface PatternDrop {
  readonly tasks: number;
  readonly seedRecurs: number;
  readonly candidateRecurs: number;
}

const byTask = (
  aim: PatternAim,
  runs: readonly SignalledRun[],
): ReadonlyMap<string, boolean> => {
  const tallies = new Map<string, { shown: number; scored: number }>();

  for (const each of runs.filter((run) => aim.isPatternTask(run.taskId))) {
    const tally = tallies.get(each.taskId.value) ?? { shown: 0, scored: 0 };

    tallies.set(each.taskId.value, {
      shown: tally.shown + (each.shown ? 1 : 0),
      scored: tally.scored + 1,
    });
  }

  return new Map(
    [...tallies.entries()].map(([task, tally]) => [
      task,
      tally.shown > 0 && tally.shown * 2 >= tally.scored,
    ]),
  );
};

export const patternDropOf = (
  aim: PatternAim,
  seed: readonly SignalledRun[],
  candidate: readonly SignalledRun[],
): PatternDrop => {
  const seedTasks = byTask(aim, seed);
  const candidateTasks = byTask(aim, candidate);
  const paired = [...candidateTasks.keys()].filter((task) =>
    seedTasks.has(task),
  );

  return {
    tasks: paired.length,
    seedRecurs: paired.filter((task) => seedTasks.get(task) === true).length,
    candidateRecurs: paired.filter((task) => candidateTasks.get(task) === true)
      .length,
  };
};

// Lenient by design, as a screen: at least 2 fewer recurring tasks, or at most half the seed's.
export const dropsPattern = (drop: PatternDrop): boolean =>
  drop.candidateRecurs < drop.seedRecurs &&
  (drop.seedRecurs - drop.candidateRecurs >= 2 ||
    drop.candidateRecurs * 2 <= drop.seedRecurs);
