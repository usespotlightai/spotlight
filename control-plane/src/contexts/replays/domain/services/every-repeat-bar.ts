import type { SignalledRun } from '@replays/domain/services/pattern-recurrence';
import { alphaOf, upperTailOf } from '@replays/domain/services/sign-test';
import type { SignTest } from '@replays/domain/value-objects/candidate-proof';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const LEAST_TASKS = 2;

interface TallyTasks {
  isPatternTask(taskId: TaskId): boolean;
}

// The most a candidate no better than the live config passes the sign test on up to `tasks` non-tied tasks.
export const signTestSizeOf = (tasks: number, candidates: number): number => {
  const alpha = alphaOf(candidates);
  let size = 0;

  for (let n = 1; n <= tasks; n += 1) {
    for (let wins = 1; wins <= n; wins += 1) {
      const tail = upperTailOf(wins, n);

      if (tail <= alpha) {
        size = Math.max(size, tail);
        break;
      }
    }
  }

  return size;
};

// The live config shows the pattern on all `repeats` runs of a task and a candidate no better on none: p^r(1-p)^r, at most 4^-r.
export const everyRepeatChanceOf = (tasks: number, repeats: number): number =>
  0.25 ** (tasks * repeats);

const barFor = (
  needed: number,
  repeats: number,
  candidates: number,
): number | null => {
  const alpha = alphaOf(candidates);
  const size = signTestSizeOf(needed, candidates);

  for (let tasks = LEAST_TASKS; tasks < needed; tasks += 1) {
    if (everyRepeatChanceOf(tasks, repeats) + size <= alpha) {
      return tasks;
    }
  }

  return null;
};

/**
 * The smaller bar of gate (a) for a failure the live config shows on every run:
 * the fewest tasks, at least two, whose chance of all coming out clean for a
 * candidate no better, added to the sign test on `needed` tasks that it may be
 * used instead of, still holds each candidate's share of alpha, however many
 * of `atMost` candidates it gates. Null when no fewer tasks do. Each repeat is
 * a run of its own, so they count as independent draws.
 */
export const everyRepeatBarOf = (input: {
  readonly needed: number;
  readonly repeats: number;
  readonly atMost: number;
}): number | null => {
  let bar = 0;

  for (
    let candidates = 1;
    candidates <= Math.max(1, input.atMost);
    candidates += 1
  ) {
    const each = barFor(input.needed, input.repeats, candidates);

    if (each === null) {
      return null;
    }
    bar = Math.max(bar, each);
  }

  return bar;
};

const runsOf = (runs: readonly SignalledRun[], task: TaskId) =>
  runs.filter((each) => each.taskId.equals(task));

// The live config showed the pattern on every one of its repeats of each task.
export const showsOnEveryRepeat = (
  runs: readonly SignalledRun[],
  tasks: readonly TaskId[],
  repeats: number,
): boolean =>
  tasks.length > 0 &&
  tasks.every((task) => {
    const mine = runsOf(runs, task).slice(0, repeats);

    return mine.length === repeats && mine.every((each) => each.shown);
  });

/**
 * Gate (a) on the smaller bar, per task the seed replayed: a win when the seed
 * showed the pattern on every repeat and the candidate on none, a loss when the
 * candidate showed it on any, else a tie. It passes only with a win on all
 * `tasks`, and its p-value bounds the whole gate: this chance plus the sign
 * test it stood in for.
 */
export const everyRepeatTestOf = (input: {
  readonly aim: TallyTasks;
  readonly seed: readonly SignalledRun[];
  readonly candidate: readonly SignalledRun[];
  readonly tasks: number;
  readonly instead: number;
  readonly repeats: number;
  readonly candidates: number;
}): SignTest => {
  const { repeats } = input;
  const seeded = input.seed.filter((each) =>
    input.aim.isPatternTask(each.taskId),
  );
  const tasks = seeded
    .map((each) => each.taskId)
    .filter(
      (task, at, all) => all.findIndex((other) => other.equals(task)) === at,
    );
  const outcomes = tasks.map((task) => {
    const seed = runsOf(seeded, task).slice(0, repeats);
    const mine = runsOf(input.candidate, task).slice(0, repeats);

    if (mine.some((each) => each.shown)) {
      return 'loss';
    }

    return seed.length === repeats &&
      seed.every((each) => each.shown) &&
      mine.length === repeats
      ? 'win'
      : 'tie';
  });
  const wins = outcomes.filter((each) => each === 'win').length;
  const losses = outcomes.filter((each) => each === 'loss').length;
  const ties = outcomes.length - wins - losses;
  const candidates = Math.max(1, Math.floor(input.candidates));
  const alpha = alphaOf(candidates);
  const pValue =
    losses === 0 && ties === 0 && wins >= Math.max(LEAST_TASKS, input.tasks)
      ? everyRepeatChanceOf(wins, repeats) +
        signTestSizeOf(input.instead, candidates)
      : 1;

  return {
    wins,
    losses,
    ties,
    pValue,
    candidates,
    alpha,
    passes: pValue <= alpha,
  };
};
