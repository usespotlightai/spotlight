// The runs a station's searches replay, while a plain search and those of up to five patterns ask for them in turn.
//
//   a pattern's search takes in runs of its tasks, the plain one evens the set out  // → soon neither changes it
import {
  REPLAY_SET_SIZE,
  type Replayable,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { NOW, STATION } from '@replays/domain/replays.fake-spec';
import type { OriginalOutcome } from '@replays/domain/services/composition';
import { withPatternTasks } from '@replays/domain/services/pattern-set-refresh';
import { refreshOf } from '@replays/domain/services/replay-set-refresh';
import { acceptedOf } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import fc from 'fast-check';

import { noting, saying, seen } from './histories';

const MINUTE_MS = 60 * 1_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const OUTCOMES: readonly OriginalOutcome[] = [
  'accepted',
  'sent-back',
  'asked',
  'failed',
  'other',
];

// A change to the set asks each search again, seconds apart.
const ASKED_APART_MS = 2_000;

// Something else asks them again this often: a search settles, a calibration is read.
const TIMES_ASKED = 8;

// A lone pattern's searches have settled for good by then.
const SETTLED_AFTER = 3;

interface Run {
  readonly outcome: OriginalOutcome;
  // Young enough that none leaves the set for its age.
  readonly days: number;
  readonly inSet: boolean;
  // Of the tasks of this pattern, or of none for 0.
  readonly pattern: number;
  readonly addedMinutesAgo: number;
}

interface History {
  readonly runs: readonly Run[];
  readonly askedAgainAfterMs: number;
  // How many of the patterns are searched for, from the first on.
  readonly patterns: number;
}

interface Station {
  readonly searches: readonly (readonly TaskId[])[];
  readonly askedAgainAfterMs: number;
  readonly newestFirst: readonly Replayable[];
  readonly originals: Parameters<typeof refreshOf>[2];
  readonly entries: readonly ReplaySetEntry[];
}

const stationOf = (history: History): Station => {
  const runs = history.runs.map((each, at) => ({
    ...each,
    runId: RunId.of(`run_${at}`),
    taskId: TaskId.of(`task_${at}`),
    // No two end at one time.
    endedAt: new Date(NOW.getTime() - (each.days + at / 1_000) * DAY_MS),
  }));
  const tasksOf = (pattern: number): readonly TaskId[] =>
    runs.filter((each) => each.pattern === pattern).map((each) => each.taskId);

  return {
    searches: [
      tasksOf(1),
      [],
      ...Array.from({ length: history.patterns - 1 }, (_, at) =>
        tasksOf(at + 2),
      ),
    ],
    askedAgainAfterMs: history.askedAgainAfterMs,
    newestFirst: [...runs]
      .sort((one, other) => other.endedAt.getTime() - one.endedAt.getTime())
      .map(({ runId, taskId, endedAt }) => ({
        runId,
        taskId,
        stationId: STATION.stationId,
        unreplayableReason: null,
        reason: null,
        endedAt,
      })),
    originals: {
      outcomes: new Map(runs.map((each) => [each.runId.value, each.outcome])),
      references: new Map(
        runs.map((each) => [each.runId.value, acceptedOf(each.runId)]),
      ),
      firstRuns: new Set(runs.map((each) => each.runId.value)),
    },
    entries: runs
      .filter((each) => each.inSet)
      .slice(0, REPLAY_SET_SIZE)
      .map(({ runId, taskId, endedAt, addedMinutesAgo }) =>
        ReplaySetEntry.of({
          runId,
          taskId,
          endedAt,
          addedAt: new Date(NOW.getTime() - addedMinutesAgo * MINUTE_MS),
          reference: acceptedOf(runId),
        }),
      ),
  };
};

const patternsOf = (station: Station): readonly (readonly TaskId[])[] =>
  station.searches.filter((each) => each.length > 0);

const LONE = 'one pattern is searched for';
const TWO = 'two patterns are searched for at once';
const MORE = 'three or more patterns are searched for at once';
const FULL = 'the set was full';
const LATELY = 'the set was filled minutes ago';

const runOf = (over: Partial<Run>): Run => ({
  outcome: 'accepted',
  days: 10,
  inSet: false,
  pattern: 0,
  addedMinutesAgo: 60 * 24 * 30,
  ...over,
});

const aFullSet = (over: Partial<Run>): readonly Run[] =>
  Array.from({ length: REPLAY_SET_SIZE }, (_, at) =>
    runOf({ inSet: true, days: 5 + at, ...over }),
  );

const ofPattern = (
  pattern: number,
  outcome: OriginalOutcome,
  tasks = 6,
): readonly Run[] =>
  Array.from({ length: tasks }, (_, at) =>
    runOf({ pattern, outcome, days: 1 + at }),
  );

const APART = [ASKED_APART_MS, 10 * MINUTE_MS, DAY_MS] as const;

oracleProperty({
  id: 'replays-pattern-sets',
  law: {
    statement:
      'When searches ask for a station’s runs again after each change, the set stops changing within one round for each run it can hold. With one pattern it settles for good after a few rounds, with a run of the pattern’s tasks in it.',
    authority:
      "pattern-set-refresh.ts, at withPatternTasks: 'the pattern takes in only as many runs as a plain refresh right after would keep, so the two never undo each other' and 'patterns' searches never take each other's runs out in turn'. pattern-set-refresh.property.spec.ts, which this replaces, says the same (R11 replay stall).",
    limits:
      'Whether it settles, not which runs it settles on: refreshes themselves are in plain tests. Several patterns may want more room than there is, so the set can change again after a while. No run grows too old meanwhile.',
  },
  owns: [
    'src/contexts/replays/domain/services/pattern-set-refresh.ts#withPatternTasks',
    'src/contexts/replays/domain/services/pattern-set-refresh.ts#withPicks',
    'src/contexts/replays/domain/services/pattern-set-refresh.ts#givable',
    'src/contexts/replays/domain/services/replay-set-refresh.ts#refreshOf',
    'src/contexts/replays/domain/services/replay-set-refresh.ts#tradedFor',
    'src/contexts/replays/domain/services/replay-set-refresh.ts#oldestOfCommonest',
  ],
  histories: {
    arbitrary: fc.record({
      runs: fc.array(
        fc.record({
          outcome: fc.constantFrom(...OUTCOMES),
          days: fc.integer({ min: 1, max: 50 }),
          inSet: fc.boolean(),
          pattern: fc.integer({ min: 0, max: 5 }),
          addedMinutesAgo: fc.constantFrom(1, 10, 60 * 24 * 30),
        }),
        { minLength: 20, maxLength: 75 },
      ),
      askedAgainAfterMs: fc.constantFrom(...APART),
      patterns: fc.integer({ min: 1, max: 5 }),
    }),
    states: [LONE, TWO, MORE, FULL, LATELY],
    runs: 250,
    fixedSeeds: [20261224],
    constructed: [
      {
        name: 'a full set of accepted runs, and a pattern of accepted ones',
        enters: [LONE, FULL],
        build: (generated: History): History => ({
          ...generated,
          patterns: 1,
          runs: [...aFullSet({}), ...ofPattern(1, 'accepted')],
        }),
      },
      {
        name: 'a set filled minutes ago, and two patterns of one outcome',
        enters: [TWO, FULL, LATELY],
        build: (generated: History): History => ({
          ...generated,
          patterns: 2,
          runs: [
            ...aFullSet({ addedMinutesAgo: 1 }),
            ...ofPattern(1, 'sent-back'),
            ...ofPattern(2, 'sent-back'),
          ],
        }),
      },
      {
        name: 'a full set, and three patterns that each want half of it',
        enters: [MORE, FULL],
        build: (generated: History): History => ({
          ...generated,
          patterns: 3,
          runs: [
            ...aFullSet({}),
            ...ofPattern(1, 'accepted', REPLAY_SET_SIZE / 2),
            ...ofPattern(2, 'accepted', REPLAY_SET_SIZE / 2),
            ...ofPattern(3, 'accepted', REPLAY_SET_SIZE / 2),
          ],
        }),
      },
    ],
  },
  resolve: stationOf,
  reached: (station) => [
    ...(patternsOf(station).length === 1 ? [LONE] : []),
    ...(patternsOf(station).length === 2 ? [TWO] : []),
    ...(patternsOf(station).length > 2 ? [MORE] : []),
    ...(station.entries.length === REPLAY_SET_SIZE ? [FULL] : []),
    ...(station.entries.length > 0 &&
    station.entries.every(
      (each) => NOW.getTime() - each.addedAt.getTime() < 15 * MINUTE_MS,
    )
      ? [LATELY]
      : []),
  ],
  model: (station) =>
    patternsOf(station).length === 1
      ? { stops: true, settles: true, holdsItsTasks: true }
      : { stops: true, settles: null, holdsItsTasks: null },
  driver: noting((station, observe) => {
    let set = ReplaySet.rehydrate({
      id: ReplaySetId.of('set_1'),
      station: STATION,
      entries: station.entries,
      createdAt: new Date(NOW.getTime() - 60 * DAY_MS),
      refreshedAt: null,
      lastRefresh: null,
      failedRefreshes: null,
      stationGoneAt: null,
      dropped: [],
      version: 0,
    });
    const { newestFirst, originals } = station;
    const runs = { recent: newestFirst, held: newestFirst };

    // Whether the search changed the set.
    const asked = (tasks: readonly TaskId[], at: Date): boolean => {
      const plain = refreshOf(set, runs, originals, at);

      set = set.refresh(
        tasks.length === 0
          ? plain
          : withPatternTasks({
              set,
              changes: plain,
              runs,
              newestFirst,
              tasks,
              taskCaused: new Set(),
              originals,
              at,
            }),
        at,
        SetUsers.none(),
      );

      return set.pullEvents().length > 0;
    };
    // The rounds it took each time until a round changed nothing, that round counted.
    const rounds: number[] = [];
    let at = NOW.getTime();

    for (let time = 0; time < TIMES_ASKED; time += 1) {
      let round = 0;
      let changed = true;

      while (changed && round <= REPLAY_SET_SIZE) {
        changed = false;
        round += 1;

        for (const tasks of station.searches) {
          at += ASKED_APART_MS;
          changed = asked(tasks, new Date(at)) || changed;
        }
      }

      rounds.push(round);
      at += station.askedAgainAfterMs;
    }

    const patterns = patternsOf(station);
    const lone = patterns.length === 1 ? patterns[0] : null;

    observe('set', {
      stops: rounds.every((each) => each <= REPLAY_SET_SIZE),
      settles: lone && rounds.slice(SETTLED_AFTER).every((each) => each === 1),
      holdsItsTasks:
        lone &&
        set.entries.some((entry) =>
          lone.some((task) => task.equals(entry.taskId)),
        ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('set', 'it settles', seen(observations, 'set'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: {
        constructed:
          'a full set of accepted runs, and a pattern of accepted ones',
      },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it goes on changing',
      law: 'it settles',
      history: {
        constructed:
          'a full set of accepted runs, and a pattern of accepted ones',
      },
      corrupt: saying('set', { stops: false }),
    },
  ],
});
