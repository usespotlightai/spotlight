// Which corrections a pattern of a line holds, as one after another is sorted and patterns are found to be the same mistake.
//
//   a new mistake; the mistake of the first            // → one pattern with both
//   a new mistake; another; the two are the same       // → one pattern with all
//   the first goes into the second, the second into the third, and a correction names the first  // → it is in the one that is left
import type {
  CorrectionGrouperPort,
  SameMistake,
} from '@maintenance/application/ports/correction-grouper.port';
import type { GroupingNoticesPort } from '@maintenance/application/ports/grouping-notices.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type {
  CorrectedTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { GroupCorrections } from '@maintenance/application/services/group-corrections.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  ESTIMATED,
  GroupingSpend,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { GroupingSpendRepository } from '@maintenance/domain/repositories/grouping-spend.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import {
  NOT_A_PATTERN,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- What the grouper answers for one correction after another ----

// An earlier correction stands for the pattern that holds it.
type Earlier = 'first' | 'second' | 'last';

interface Answer {
  // The mistakes of the correction: those of earlier ones, and a new one.
  readonly like: readonly Earlier[];
  readonly isNew: boolean;
  // The patterns that are the same mistake, the first of each two going into the other.
  readonly same: readonly (readonly [Earlier, Earlier])[];
}

const STEPS = [
  'no mistake',
  'a new mistake',
  'the mistake of the first',
  'the mistake of the last',
  'the mistakes of the first and the last, and a new one',
  'a new mistake; the last goes into the first',
  'the mistakes of the first and the last, which are the same',
  'the mistake of the first; it goes into the second, and that into the last',
] as const;

type Step = (typeof STEPS)[number];

const ANSWERS: Readonly<Record<Step, Answer>> = {
  'no mistake': { like: [], isNew: false, same: [] },
  'a new mistake': { like: [], isNew: true, same: [] },
  'the mistake of the first': { like: ['first'], isNew: false, same: [] },
  'the mistake of the last': { like: ['last'], isNew: false, same: [] },
  'the mistakes of the first and the last, and a new one': {
    like: ['first', 'last'],
    isNew: true,
    same: [],
  },
  'a new mistake; the last goes into the first': {
    like: [],
    isNew: true,
    same: [['last', 'first']],
  },
  'the mistakes of the first and the last, which are the same': {
    like: ['first', 'last'],
    isNew: false,
    same: [
      ['first', 'last'],
      ['last', 'first'],
    ],
  },
  'the mistake of the first; it goes into the second, and that into the last': {
    like: ['first'],
    isNew: false,
    same: [
      ['first', 'second'],
      ['second', 'last'],
    ],
  },
};

const placeOf = (earlier: Earlier, now: number): number =>
  earlier === 'first' ? 0 : earlier === 'second' ? 1 : now - 1;

// ---- The model ----

// A pattern as the corrections it holds, in the order they came.
type Held = readonly number[];

const inOrder = (held: Iterable<number>): Held =>
  [...held].sort((a, b) => a - b);

// Of several patterns that hold a correction, the one whose corrections read first.
const oneHolding = (patterns: readonly Held[], place: number): number => {
  let found = -1;

  for (const [index, held] of patterns.entries()) {
    if (
      held.includes(place) &&
      (found < 0 || held.join() < patterns[found].join())
    ) {
      found = index;
    }
  }

  return found;
};

const expectedOf = (steps: readonly Step[]): readonly string[] => {
  let patterns: readonly Held[] = [];

  for (const [now, step] of steps.entries()) {
    const { like, isNew, same } = ANSWERS[step];
    // Every pattern is known by where it stood before this answer.
    const named = (each: Earlier): number =>
      oneHolding(patterns, placeOf(each, now));
    const groups = patterns.map((held, index) => ({
      was: new Set([index]),
      held: new Set(held),
    }));

    for (const [one, other] of same) {
      const a = groups.find((each) => each.was.has(named(one)));
      const b = groups.find((each) => each.was.has(named(other)));

      if (a && b && a !== b) {
        for (const was of a.was) {
          b.was.add(was);
        }
        for (const held of a.held) {
          b.held.add(held);
        }
        groups.splice(groups.indexOf(a), 1);
      }
    }

    for (const each of like) {
      groups.find((group) => group.was.has(named(each)))?.held.add(now);
    }

    patterns = [
      ...groups.map((each) => inOrder(each.held)),
      ...(isNew ? [[now]] : []),
    ];
  }

  return patterns.map((each) => each.join()).sort();
};

// ---- The driver ----

const NOW = new Date('2026-12-24T10:00:00.000Z');

const WORKSPACE = WorkspaceId.of('ws_1');

const TEAM = TeamId.of('team_1');

const LINE = LineId.of('line_1');

const placeIn = (id: CorrectionId): number => Number(id.value.split('_')[1]);

const heldBy = (pattern: Pattern): readonly number[] =>
  pattern.members
    .map((each) => placeIn(each.correctionId))
    .sort((a, b) => a - b);

const walked = async (
  steps: readonly Step[],
): Promise<{ held: readonly string[]; sorted: number }> => {
  const patterns = new Map<string, Pattern>();
  const corrections: Correction[] = [];
  let grouping: TaskGrouping | null = null;
  let spend = GroupingSpend.none({
    teamId: TEAM,
    workspaceId: WORKSPACE,
    at: NOW,
  });
  let made = 0;
  const keep = async (pattern: Pattern): Promise<void> => {
    if (pattern.isWithdrawn) {
      patterns.delete(pattern.id.value);
    } else {
      patterns.set(pattern.id.value, pattern);
    }
  };
  // The grouper names a pattern by its key: of several that hold the correction, the one that began first.
  const keyHolding = (place: number): string | null =>
    [...patterns.values()]
      .map((each) => ({ key: each.key, places: heldBy(each) }))
      .filter((each) => each.places.includes(place))
      .sort((a, b) => a.places[0] - b.places[0])[0]?.key ?? null;
  const sorting = new GroupCorrections(
    partial<TaskGroupingRepository>({
      nextDue: async (now) => (grouping?.isDue(now) ? grouping : null),
      ofTask: async () => grouping,
      ofTaskLocked: async () => grouping,
      save: async (saved) => {
        grouping = saved;
      },
    }),
    partial<CorrectionRepository>({
      ofTask: async (taskId) =>
        corrections.filter((each) => each.taskId.equals(taskId)),
      find: async (ids) =>
        corrections.filter((each) => ids.some((id) => id.equals(each.id))),
      causeBeingRead: async () => new Set<string>(),
      save: async (correction) => {
        corrections[placeIn(correction.id)] = correction;
      },
    }),
    partial<PatternRepository>({
      ofLine: async () => [...patterns.values()],
      ofLineLocked: async () => [...patterns.values()],
      lockLines: async () => {},
      withKey: async (_line, _source, key) =>
        [...patterns.values()].find((each) => each.key === key) ?? null,
      add: keep,
      save: keep,
    }),
    partial<GroupingSpendRepository>({
      month: async () => spend,
      holding: async (_team, session) => (spend.holds(session) ? spend : null),
      save: async (saved) => {
        spend = saved;
      },
    }),
    partial<CorrectionGrouperPort>({
      group: async () => {
        const now = corrections.length - 1;
        const { like, isNew, same } = ANSWERS[steps[now]];
        const keyOf = (each: Earlier) => keyHolding(placeOf(each, now));
        const keys = [...like.map(keyOf), isNew ? `mistake-${now}` : null];
        const named = keys.flatMap((key) =>
          key === null
            ? []
            : [
                {
                  key,
                  summary: 'The agents forget it',
                  type: 'codebase' as const,
                },
              ],
        );

        return {
          status: 'grouped',
          classifications: new Map([
            [
              `correction_${now}`,
              named.length === 0 ? NOT_A_PATTERN : patternClassification(named),
            ],
          ]),
          sameMistakes: same.flatMap(([one, other]): SameMistake[] => {
            const key = keyOf(one);
            const into = keyOf(other);

            return key === null || into === null ? [] : [{ key, into }];
          }),
          charge: ESTIMATED,
        };
      },
    }),
    partial<LinesPort>({
      line: async () => partial<MaintainedLine>({ enabled: true }),
      countOfTeam: async () => 20,
    }),
    partial<WorkPort>({
      task: async () => partial<CorrectedTask>({ title: 'Write the README' }),
    }),
    partial<GroupingNoticesPort>({}),
    {
      generate: () => {
        made += 1;

        return `pattern_${made}`;
      },
    },
    { now: () => NOW, sleep: async () => {} },
    partial<LoggerPort>({ info: () => {}, warn: () => {}, error: () => {} }),
    { inTransaction: async <T,>(work: () => Promise<T>) => work() },
    {
      report: (error) => {
        throw error;
      },
    },
    telemetryInMemory(),
  );

  for (const now of steps.keys()) {
    const taskId = TaskId.of(`task_${now}`);

    corrections.push(
      Correction.noted({
        id: CorrectionId.of(`correction_${now}`),
        workspaceId: WORKSPACE,
        teamId: TEAM,
        lineId: LINE,
        stationId: StationId.of('station_build'),
        taskId,
        runId: RunId.of(`run_${now}`),
        source: 'message',
        key: 'note:1',
        text: `Correction ${now}`,
        place: null,
        pair: null,
        reviewedHead: null,
        notePosition: 1,
        author: null,
        at: new Date(NOW.getTime() - (steps.length - now) * 60_000),
      }),
    );
    grouping = TaskGrouping.decided({
      taskId,
      workspaceId: WORKSPACE,
      teamId: TEAM,
      lineId: LINE,
    });
    await sorting.processDue();
    await sorting.idle();
  }

  return {
    held: [...patterns.values()].map((each) => heldBy(each).join()).sort(),
    sorted: corrections.filter((each) => each.classified).length,
  };
};

const HISTORIES = sequences(STEPS, 4);

// The second pattern goes into the first: one holds corrections 0 and 1, the other correction 2.
const MERGED = present(
  HISTORIES.find(
    (steps) =>
      steps.join(' / ') ===
      'a new mistake / a new mistake / a new mistake; the last goes into the first',
  ),
);

oracleProperty({
  id: 'maintenance-sorted-corrections',
  law: {
    statement:
      'A correction is in the pattern of each mistake it is sorted into, once in each. When patterns turn out to be the same mistake they become one, which holds the corrections of both, and what was sorted into any of them goes to the one that is left. No pattern loses a correction, and no correction that names a mistake is left without a pattern.',
    authority:
      "The code's own: 'absorbed a pattern into one that names the same mistake' in group-corrections.service.ts, and group-corrections.service.spec.ts: 'puts one correction into each pattern it names, and into one only once' and 'follows a pattern through each one that took it in, also when two name each other'.",
    limits:
      'Up to four corrections of one line, each on a task of its own and sorted alone. No pattern is filed, and all are about the change. Which of two patterns is left is in pattern-absorption.spec.ts. The corrections share no words, so no pattern becomes one with another by its words alone.',
  },
  owns: [
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.grouped',
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.absorbedSameMistakes',
    'src/contexts/maintenance/application/services/group-corrections.service.ts#GroupCorrections.joined',
    'src/contexts/maintenance/application/services/group-corrections.service.ts#keptKeyOf',
  ],
  histories: HISTORIES,
  label: (steps) => steps.join(' / ') || 'nothing is sorted',
  model: expectedOf,
  driver: noting(async (steps, observe) => {
    const { held, sorted } = await walked(steps);

    observe('patterns', held);
    observe('sorted', sorted);
  }),
  check: (steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'sorted',
      'each correction is sorted',
      seen(observations, 'sorted'),
      steps.length,
    ) ??
    differs(
      'patterns',
      'the corrections each pattern holds',
      seen(observations, 'patterns'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a correction is left',
      law: 'each correction is sorted',
      history: { enumerated: 0 },
      corrupt: saying('sorted', 1),
    },
    {
      name: 'the pattern that is left loses a correction of the one it took in',
      law: 'the corrections each pattern holds',
      history: { enumerated: HISTORIES.indexOf(MERGED) },
      corrupt: saying('patterns', ['0', '2']),
    },
  ],
});
