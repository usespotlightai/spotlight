import {
  everyRepeatChanceOf,
  everyRepeatTestOf,
  LEAST_TASKS,
  showsOnEveryRepeat,
} from '@replays/domain/services/every-repeat-bar';
import type { SignalledRun } from '@replays/domain/services/pattern-recurrence';
import { alphaOf, signTestOf } from '@replays/domain/services/sign-test';
import type {
  GateBar,
  PatternGate,
  SignTally,
} from '@replays/domain/value-objects/candidate-proof';
import { heldOutShareOf } from '@replays/domain/value-objects/held-out-split.vo';
import {
  CLASSING_TASKS,
  LEAST_WIDE_TASKS,
  type PatternAim,
} from '@replays/domain/value-objects/pattern-aim.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// The tasks a tally counts: the pattern's own, or the gate tasks recorded after its evidence pack was frozen.
interface TallyTasks {
  isPatternTask(taskId: TaskId): boolean;
}

interface TaskSignal {
  readonly shown: number;
  readonly scored: number;
  // Each scored run, in replay order.
  readonly runs: readonly boolean[];
}

const byTask = (
  aim: TallyTasks,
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
  aim: TallyTasks,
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
  aim: TallyTasks,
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
  aim: TallyTasks,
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

// The tasks gate (a) counts, and the seed's runs of them, when not the held-out pattern tasks.
interface GatedTasks {
  readonly tasks: TallyTasks;
  readonly seed: readonly SignalledRun[];
  readonly bar?: GateBar;
  readonly stationWide?: boolean;
}

// The held-out tasks gate (a) counts: every one for a station-wide pattern, the pattern's own for a task-bound one at a quiet station.
const heldOutGateTasksOf = (
  aim: PatternAim,
  heldOut: readonly TaskId[],
): readonly TaskId[] => {
  const tasks = heldOut.filter(
    (task, at, all) => all.findIndex((other) => other.equals(task)) === at,
  );

  if (aim.failureKind === 'station-wide') {
    return tasks;
  }

  return aim.quiet && aim.failureKind === 'task-bound'
    ? tasks.filter((task) => aim.isPatternTask(task))
    : [];
};

// Whether so many held-out tasks could decide gate (a) for as many candidates as it may gate: by the sign test, or by the smaller bar should the live config show the pattern on every repeat.
export const heldOutCouldGate = (input: {
  readonly aim: PatternAim;
  readonly heldOut: readonly TaskId[];
  readonly repeats: number;
  readonly candidates: number;
}): boolean => {
  const tasks = heldOutGateTasksOf(input.aim, input.heldOut).length;

  return (
    tasks > 0 &&
    (signTestOf({ wins: tasks, losses: 0, ties: 0 }, input.candidates).passes ||
      (tasks >= LEAST_TASKS &&
        everyRepeatChanceOf(tasks, input.repeats) <= alphaOf(input.candidates)))
  );
};

/**
 * A station-wide pattern shows on every task, so gate (a) counts every
 * held-out task, which no proposer saw, and waits for no new ones; at a quiet
 * station, a task-bound one counts its held-out own tasks. When the sign test
 * could not pass on so few and the live config showed the pattern on every
 * repeat of each, the smaller bar on all of them instead.
 */
export const heldOutGateOf = (input: {
  readonly aim: PatternAim;
  readonly heldOut: readonly TaskId[];
  readonly seed: readonly SignalledRun[];
  readonly repeats: number;
  readonly candidates: number;
}): GatedTasks | null => {
  const tasks = heldOutGateTasksOf(input.aim, input.heldOut);

  if (tasks.length === 0) {
    return null;
  }

  const { repeats } = input;
  const smaller =
    tasks.length >= LEAST_TASKS &&
    !signTestOf({ wins: tasks.length, losses: 0, ties: 0 }, input.candidates)
      .passes &&
    everyRepeatChanceOf(tasks.length, repeats) <= alphaOf(input.candidates) &&
    showsOnEveryRepeat(input.seed, tasks, repeats);

  return {
    tasks: { isPatternTask: (task) => tasks.some((each) => each.equals(task)) },
    seed: input.seed,
    ...(input.aim.failureKind === 'station-wide' ? { stationWide: true } : {}),
    ...(smaller
      ? {
          bar: {
            kind: 'every-repeat',
            tasks: tasks.length,
            instead: tasks.length,
            repeats,
          },
        }
      : {}),
  };
};

/**
 * Gate (a), by an exact sign test at the search's Bonferroni share of alpha:
 * on the prospective gate tasks against the seed's replays of them when the
 * search gated on new tasks, on every held-out task for a station-wide
 * pattern, else on the held-out pattern tasks. On tasks the live config
 * showed the pattern on every repeat of, the smaller bar's exact test instead.
 */
export const patternGateOf = (input: {
  readonly aim: PatternAim;
  readonly seed: readonly SignalledRun[];
  readonly searched: readonly SignalledRun[];
  readonly heldOut: readonly SignalledRun[];
  readonly candidates: number;
  readonly gate?: GatedTasks | null;
}): PatternGate => {
  const { aim, seed } = input;
  const gated = input.gate ?? null;
  const gateTasks = gated?.tasks ?? aim;
  const gateSeed = gated?.seed ?? seed;
  // On the tasks the screen counts, so a station-wide pattern's drop is read on every searched task.
  const searchedDrop = signalDropOf(
    { isPatternTask: (task) => aim.screensOn(task) },
    seed,
    input.searched,
  );
  const heldOutDrop = signalDropOf(gateTasks, gateSeed, input.heldOut);
  const bar = gated?.bar;

  return {
    ...(bar?.kind === 'every-repeat'
      ? everyRepeatTestOf({
          ...bar,
          aim: gateTasks,
          seed: gateSeed,
          candidate: input.heldOut,
          candidates: input.candidates,
        })
      : signTestOf(
          gateTallyOf(gateTasks, gateSeed, input.heldOut),
          input.candidates,
        )),
    ...(bar ? { bar } : {}),
    ...(gated?.stationWide ? { stationWide: true } : {}),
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
  readonly gate: {
    readonly spentTasks: readonly { readonly taskId: TaskId }[];
  } | null;
}

// The tasks earlier searches for the pattern gated a candidate on: held-out pattern tasks, and new tasks a gate replayed. Each task tests a fix for a pattern once.
export const spentGateTasksOf = (
  searches: readonly GatedSearch[],
  aim: PatternAim | null,
): readonly TaskId[] => {
  if (aim === null) {
    return [];
  }

  const same = searches.filter((each) => each.aim?.code === aim.code);
  const spent = [
    ...same
      .filter((each) => each.heldOut.length > 0)
      .flatMap((each) => each.split.heldOut.map((entry) => entry.taskId))
      .filter((task) => aim.isPatternTask(task)),
    ...same.flatMap((each) =>
      (each.gate?.spentTasks ?? []).map((entry) => entry.taskId),
    ),
  ];

  return spent.filter(
    (task, at) => !spent.slice(0, at).some((each) => each.equals(task)),
  );
};

// A search that proves a pattern's fix by replay gates it on new tasks, so proposers may see every one of the pattern's own; at a quiet station on the tasks it holds out.
export const gatesOnNewTasks = (aim: PatternAim | null | undefined): boolean =>
  aim !== null && aim !== undefined && !aim.provesOnCanary && !aim.quiet;

/**
 * A pattern on so many of the set's tasks that the others are fewer than a
 * split holds out. Its own tasks are held out then, unseen by the search
 * agent, and gate (b) bounds a loss on every held-out task, as for a search
 * aimed at no pattern (R11-P1-77).
 */
export const pervadesSet = (
  aim: PatternAim | null | undefined,
  entries: readonly { readonly taskId: TaskId }[],
): boolean => {
  // A quiet station's gate (a) counts its held-out own tasks, so they stay off gate (b).
  if (!aim || aim.provesOnCanary || aim.quiet) {
    return false;
  }

  const tasks = [
    ...new Map(
      entries.map((each) => [each.taskId.value, each.taskId]),
    ).values(),
  ];
  const others = tasks.filter((task) => !aim.isPatternTask(task)).length;

  return tasks.length > 0 && others < heldOutShareOf(tasks.length);
};

// The tasks a split holds out none of: all of the pattern's, when gate (a) waits for new ones, unless it pervades the set; at a quiet station the first few the set holds, so the seed classes the pattern on tasks its gate does not count.
export const gatedTasksOf = (
  aim: PatternAim | null | undefined,
  entries: readonly { readonly taskId: TaskId }[],
): readonly TaskId[] => {
  if (!aim || aim.provesOnCanary) {
    return [];
  }
  if (aim.quiet) {
    return ownInSet(aim, entries).slice(0, LEAST_WIDE_TASKS);
  }

  return pervadesSet(aim, entries) ? [] : aim.tasks;
};

// The tasks a split keeps searched where the set has room besides: enough of a conditional signal's own and other tasks for its seed to class it station-wide.
export const classingTasksOf = (
  aim: PatternAim | null | undefined,
  entries: readonly { readonly taskId: TaskId }[],
): readonly TaskId[] => {
  if (!aim || aim.provesOnCanary || aim.gate !== 'conditional') {
    return [];
  }

  const gated = gatedTasksOf(aim, entries);
  const own = ownInSet(aim, entries)
    .slice(0, CLASSING_TASKS)
    .filter((task) => !gated.some((each) => each.equals(task)));
  const others = [...new Set(entries.map((each) => each.taskId.value))]
    .map((task) => TaskId.of(task))
    .filter((task) => !aim.isPatternTask(task))
    .slice(0, CLASSING_TASKS);

  return [...own, ...others];
};

const ownInSet = (
  aim: PatternAim,
  entries: readonly { readonly taskId: TaskId }[],
): readonly TaskId[] =>
  aim.tasks.filter((task) => entries.some((each) => each.taskId.equals(task)));

// Decided before the search starts: a pattern that came too rarely to show on enough new tasks within the wait is gated at a quiet station, on held-out tasks once its seed classed it, else by a canary.
export const provenAimOf = (
  aim: PatternAim,
  gate: { readonly needed: number; readonly waitDays: number },
): PatternAim =>
  gatesOnNewTasks(aim) &&
  (aim.tasksExpectedIn(gate.waitDays) ?? Number.POSITIVE_INFINITY) < gate.needed
    ? aim.atQuietStation()
    : aim;

// The aim a requested search compares on. A person's own fix waits for no new failing tasks: the pattern's evidence tasks, held out at a quiet station, gate it. Spotlight's ask is gated as provenAimOf decides.
export const requestedAimOf = (
  aim: PatternAim,
  by: 'person' | 'spotlight',
  gate: { readonly needed: number; readonly waitDays: number },
): PatternAim =>
  by === 'person' ? aim.atQuietStation() : provenAimOf(aim, gate);

// Whether its tasks could decide gate (a): even a win on every task that was not a tie would not pass, so a failed test says nothing yet. On the smaller bar, a task the candidate showed the pattern on decides.
export const gateDecides = (
  gate: SignTally & {
    readonly candidates: number;
    readonly passes?: boolean;
    readonly bar?: GateBar;
  },
): boolean =>
  gate.bar?.kind === 'every-repeat'
    ? gate.passes === true || gate.losses > 0
    : signTestOf(
        { wins: gate.wins + gate.losses, losses: 0, ties: gate.ties },
        gate.candidates,
      ).passes;
