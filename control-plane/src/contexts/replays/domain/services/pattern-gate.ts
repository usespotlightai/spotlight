import type { SignalledRun } from '@replays/domain/services/pattern-recurrence';
import { signTestOf } from '@replays/domain/services/sign-test';
import type {
  PatternGate,
  SignTally,
} from '@replays/domain/value-objects/candidate-proof';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

interface TaskSignal {
  readonly shown: number;
  readonly scored: number;
  // Each scored run, in replay order.
  readonly runs: readonly boolean[];
}

const byTask = (
  aim: PatternAim,
  runs: readonly SignalledRun[],
): ReadonlyMap<string, TaskSignal> => {
  const tallies = new Map<string, TaskSignal>();

  for (const each of runs.filter((run) => aim.isPatternTask(run.taskId))) {
    const tally = tallies.get(each.taskId.value) ?? {
      shown: 0,
      scored: 0,
      runs: [],
    };

    tallies.set(each.taskId.value, {
      shown: tally.shown + (each.shown ? 1 : 0),
      scored: tally.scored + 1,
      runs: [...tally.runs, each.shown],
    });
  }

  return tallies;
};

const pairedOf = (
  aim: PatternAim,
  seed: readonly SignalledRun[],
  candidate: readonly SignalledRun[],
) => {
  const seedTasks = byTask(aim, seed);
  const candidateTasks = byTask(aim, candidate);

  return [...candidateTasks.entries()].flatMap(([task, mine]) => {
    const theirs = seedTasks.get(task);

    return theirs ? [{ seed: theirs, candidate: mine }] : [];
  });
};

// Per pattern task both replayed, on as many runs a side, so a candidate like the seed wins as often as it loses: a win when the seed showed it in a replay and the candidate in none, a loss the other way round.
export const gateTallyOf = (
  aim: PatternAim,
  seed: readonly SignalledRun[],
  candidate: readonly SignalledRun[],
): SignTally => {
  const paired = pairedOf(aim, seed, candidate).map((each) => {
    const runs = Math.min(each.seed.runs.length, each.candidate.runs.length);

    return {
      seed: each.seed.runs.slice(0, runs).some(Boolean),
      candidate: each.candidate.runs.slice(0, runs).some(Boolean),
    };
  });
  const wins = paired.filter((each) => each.seed && !each.candidate).length;
  const losses = paired.filter((each) => !each.seed && each.candidate).length;

  return { wins, losses, ties: paired.length - wins - losses };
};

// How much smaller a share of its runs of the paired pattern tasks show the pattern than the seed's do.
export const signalDropOf = (
  aim: PatternAim,
  seed: readonly SignalledRun[],
  candidate: readonly SignalledRun[],
): number | null => {
  const paired = pairedOf(aim, seed, candidate);

  if (paired.length === 0) {
    return null;
  }

  const rateOf = (side: 'seed' | 'candidate') =>
    paired.reduce((sum, each) => sum + each[side].shown, 0) /
    paired.reduce((sum, each) => sum + each[side].scored, 0);

  return rateOf('seed') - rateOf('candidate');
};

// Gate (a): the held-out pattern tasks decide, by an exact sign test at the search's Bonferroni share of alpha.
export const patternGateOf = (input: {
  readonly aim: PatternAim;
  readonly seed: readonly SignalledRun[];
  readonly searched: readonly SignalledRun[];
  readonly heldOut: readonly SignalledRun[];
  readonly candidates: number;
}): PatternGate => {
  const { aim, seed } = input;
  const searchedDrop = signalDropOf(aim, seed, input.searched);
  const heldOutDrop = signalDropOf(aim, seed, input.heldOut);

  return {
    ...signTestOf(gateTallyOf(aim, seed, input.heldOut), input.candidates),
    searchedDrop,
    heldOutDrop,
    fitted:
      searchedDrop !== null &&
      heldOutDrop !== null &&
      searchedDrop > 0 &&
      heldOutDrop < searchedDrop / 2,
  };
};

interface GatedSearch {
  readonly aim: PatternAim | null;
  readonly heldOut: readonly unknown[];
  readonly split: { readonly heldOut: readonly { readonly taskId: TaskId }[] };
}

// The pattern's tasks that earlier searches for it held out to gate a candidate: each task tests a fix for a pattern once.
export const spentGateTasksOf = (
  searches: readonly GatedSearch[],
  aim: PatternAim | null,
): readonly TaskId[] => {
  if (aim === null) {
    return [];
  }

  const spent = searches
    .filter((each) => each.aim?.code === aim.code && each.heldOut.length > 0)
    .flatMap((each) => each.split.heldOut.map((entry) => entry.taskId))
    .filter((task) => aim.isPatternTask(task));

  return spent.filter(
    (task, at) => !spent.slice(0, at).some((each) => each.equals(task)),
  );
};
