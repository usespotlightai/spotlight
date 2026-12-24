// When a station's runs fill too much of their context window, and when a fix of that worked.
//
//   5 of 10 runs at 60% of the window   // → found, 50%
//   after a fix, 3 of the first 10      // → over
import {
  contextPressureFinding,
  contextPressureSettling,
} from '@maintenance/domain/services/usage-detectors/context-pressure';
import { settleScopeOf } from '@maintenance/domain/services/usage-detectors/usage-detection';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import type {
  RunContext,
  UsageRun,
} from '@maintenance/domain/value-objects/usage-run';
import { oracleProperty } from '@tanstack/oracles';

import { noting } from './histories';
import {
  type Block,
  blocksOf,
  DAY_MS,
  factOf,
  isAfterFix,
  kindsIn,
  MINUTE_MS,
  NOW,
  saidInAnyOrder,
  settled,
  STATION,
  told,
  usageRun,
} from './usage-runs.mjs';

const read = (tokens: number, overflowed = false): RunContext => ({
  tokens,
  window: 200_000,
  overflowed,
});

const CONTEXTS = {
  low: read(80_000),
  'just under 60%': read(119_999),
  'at 60%': read(120_000),
  overflowed: read(20_000, true),
  'overflowed unread': { tokens: null, window: null, overflowed: true },
  unknown: null,
  'window not known': { tokens: 150_000, window: null, overflowed: false },
} as const satisfies Record<string, RunContext | null>;

type Kind = keyof typeof CONTEXTS;

const KINDS = [
  'low',
  'just under 60%',
  'at 60%',
  'overflowed',
  'overflowed unread',
  'unknown',
  'window not known',
] as const satisfies readonly Kind[];

const isOver = (kind: Kind): boolean =>
  ['at 60%', 'overflowed', 'overflowed unread'].includes(kind);
const isKnown = (kind: Kind): boolean =>
  kind !== 'unknown' && kind !== 'window not known';
const overflows = (kind: Kind): boolean => kind.startsWith('overflowed');

const FOURTEEN_DAYS_AGO = NOW.getTime() - 14 * DAY_MS;

// Three full runs before the others.
const BEFORE = {
  'nothing before': null,
  'three full just before the 14 days': FOURTEEN_DAYS_AGO - 1,
  'three full as the 14 days begin': FOURTEEN_DAYS_AGO,
} as const;
const BEFORES = [
  'nothing before',
  'three full just before the 14 days',
  'three full as the 14 days begin',
] as const;
const THREE_FULL: readonly Kind[] = ['at 60%', 'at 60%', 'at 60%'];

const TASKS = [1, 2] as const;

oracleProperty({
  id: 'maintenance-context-pressure',
  law: {
    statement:
      'Context pressure is found when half or more of the last 10 runs of the last 14 days used 60% or more of their context window, from 5 runs on 2 tasks. A run that overflowed counts as full. A run whose use is not known does not count.',
    authority:
      "context-pressure.ts: 'the bar sits below the smallest usable share seen, and a run that overflowed counts as full', and its finding: '… of the last 10 runs used 60% or more of the context window … The limit is 50% of the runs'. context-pressure.spec.ts: 'counts a run that overflowed before any reading as full'.",
    limits:
      'Every window has the same size. The wording, the examples and the median are left to context-pressure.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/context-pressure.ts#contextPressureFinding',
    'src/contexts/maintenance/domain/services/usage-detectors/context-pressure.ts#measured',
    'src/contexts/maintenance/domain/services/usage-detectors/context-pressure.ts#useOf',
    'src/contexts/maintenance/domain/services/usage-detectors/context-pressure.ts#overOf',
  ],
  histories: blocksOf(KINDS, [1, 4], 3).flatMap((blocks) =>
    BEFORES.flatMap((before) =>
      TASKS.filter((tasks) => tasks === 2 || before === 'nothing before').map(
        (tasks) => ({ blocks, before, tasks }),
      ),
    ),
  ),
  label: ({ blocks, before, tasks }) =>
    `${before}, then ${told(blocks)}; ${tasks} tasks`,
  resolve: (history) => history,
  model: ({ blocks, before, tasks }) => {
    const last = [
      ...(before === 'three full as the 14 days begin' ? THREE_FULL : []),
      ...kindsIn(blocks).filter(isKnown),
    ].slice(-10);
    const over = last.filter(isOver).length;

    return last.length >= 5 && tasks === 2 && over * 2 >= last.length
      ? {
          percent: Math.round((over / last.length) * 100),
          limit: 50,
          runs: last.length,
          tasks: 2,
          overflowed: last.filter(overflows).length,
          afterFix: false,
        }
      : null;
  },
  driver: noting(({ blocks, before, tasks }, observe) => {
    const at = BEFORE[before];
    const kinds = kindsIn(blocks);
    const runs: UsageRun[] = [
      ...(at === null
        ? []
        : THREE_FULL.map((kind, index) =>
            usageRun(index, `task_${index % tasks}`, new Date(at), {
              context: CONTEXTS[kind],
            }),
          )),
      ...kinds.map((kind, index) =>
        usageRun(
          index + 3,
          `task_${index % tasks}`,
          new Date(NOW.getTime() - (kinds.length - index) * MINUTE_MS),
          { context: CONTEXTS[kind] },
        ),
      ),
    ];
    const saidOf = (given: readonly UsageRun[]) => {
      const finding = contextPressureFinding({
        station: STATION,
        runs: given,
        now: NOW,
      });

      return finding === null
        ? null
        : {
            percent: finding.measure.value,
            limit: finding.measure.threshold,
            runs: finding.runs,
            tasks: finding.tasks,
            overflowed: Number(
              factOf(finding, 'Runs that overflowed the context window')?.split(
                ' ',
              )[0] ?? 0,
            ),
            afterFix: isAfterFix(finding),
          };
    };

    observe('said', saidOf(runs));
    observe('reverse', saidOf([...runs].reverse()));
  }),
  ...saidInAnyOrder('half of the last 10 runs at 60% or more'),
});

const FIXED_AT = new Date(NOW.getTime() - 20 * DAY_MS);

type FixedKind =
  | 'low'
  | 'over'
  | 'overflowed'
  | 'unknown'
  | 'over on the old config'
  | 'over on no known config';

const FIXED: Readonly<Record<FixedKind, Partial<UsageRun>>> = {
  low: { context: CONTEXTS['just under 60%'], agentFingerprint: 'config_new' },
  over: { context: CONTEXTS['at 60%'], agentFingerprint: 'config_new' },
  overflowed: { context: CONTEXTS.overflowed, agentFingerprint: 'config_new' },
  unknown: { context: null, agentFingerprint: 'config_new' },
  'over on the old config': { context: CONTEXTS['at 60%'] },
  'over on no known config': {
    context: CONTEXTS['at 60%'],
    agentFingerprint: null,
  },
};
const FIXED_KINDS = [
  'low',
  'over',
  'overflowed',
  'unknown',
  'over on the old config',
  'over on no known config',
] as const satisfies readonly FixedKind[];

const NINE_LOW: Block<FixedKind> = [9, 'low'];

const DAYS_SINCE_FIX = [13, 14] as const;
const SECOND_TASK = ['every other run', 'the last run'] as const;

oracleProperty({
  id: 'maintenance-context-pressure-settling',
  law: {
    statement:
      'A fix of context pressure is judged on the first 10 runs after it whose use is known, once the runs so far are on 2 tasks: it did not work when 3 or more of them used 60% or more. Until 14 days after the fix only runs on another agent config count, then every run does.',
    authority:
      "context-pressure.spec.ts: 'settles when fewer than 3 of the next 10 runs go over 60%', 'judges only the first 10 runs, even when it waits past them for another task', 'counts runs on any config once the settle window ends', and 'opens again when 3 of the next 10 runs overflow their window'.",
    limits:
      'A fix that was a config change of the station itself has its own scope, which usage-detection.spec.ts covers.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/context-pressure.ts#contextPressureSettling',
    'src/contexts/maintenance/domain/services/usage-detectors/usage-detection.ts#settleWindowOf',
    'src/contexts/maintenance/domain/services/usage-detectors/usage-detection.ts#settleWaitingOf',
    'src/contexts/maintenance/domain/services/usage-detectors/usage-detection.ts#onSettleScope',
  ],
  histories: blocksOf(FIXED_KINDS, [1, 2, 3], 2).flatMap((blocks) =>
    [blocks, [...blocks, NINE_LOW], [NINE_LOW, ...blocks]].flatMap((after) =>
      DAYS_SINCE_FIX.flatMap((days) =>
        SECOND_TASK.map((secondTask) => ({ after, days, secondTask })),
      ),
    ),
  ),
  label: ({ after, days, secondTask }) =>
    `${told(after)}; ${days} days after the fix, ${secondTask} on the second task`,
  resolve: (history) => history,
  model: ({ after, days, secondTask }) => {
    const anyConfig = days >= 14;
    const all = kindsIn(after);
    const counted = all.flatMap((kind, index) =>
      kind === 'unknown' || (!anyConfig && kind.includes('config'))
        ? []
        : [
            {
              over: kind !== 'low',
              second:
                secondTask === 'every other run'
                  ? index % 2 === 1
                  : index === all.length - 1,
            },
          ],
    );

    if (counted.length < 10) {
      return {
        kind: 'waiting',
        runs: counted.length,
        for: anyConfig ? 'runs' : 'runs-on-new-config',
      };
    }

    if (
      !counted.some((each) => each.second) ||
      counted.every((each) => each.second)
    ) {
      return { kind: 'waiting', runs: 10, for: 'another-task' };
    }

    const over = counted.slice(0, 10).filter((each) => each.over).length;

    return over < 3
      ? { kind: 'under' }
      : {
          kind: 'over',
          percent: over * 10,
          limit: 30,
          runs: 10,
          afterFix: true,
        };
  },
  driver: noting(({ after, days, secondTask }, observe) => {
    const all = kindsIn(after);
    const runs = all.map((kind, index) =>
      usageRun(
        index,
        (
          secondTask === 'every other run'
            ? index % 2 === 1
            : index === all.length - 1
        )
          ? 'task_2'
          : 'task_1',
        new Date(FIXED_AT.getTime() + (index + 1) * MINUTE_MS),
        FIXED[kind],
      ),
    );
    const finding = contextPressureFinding({
      station: STATION,
      runs: Array.from({ length: 10 }, (_, index) =>
        usageRun(
          100 + index,
          `task_${index % 2}`,
          new Date(FIXED_AT.getTime() - (index + 1) * MINUTE_MS),
          { context: CONTEXTS['at 60%'] },
        ),
      ),
      now: FIXED_AT,
    });

    if (finding === null) {
      throw new Error('full runs are no context pressure');
    }

    const scope = settleScopeOf({
      window: USAGE_DETECTOR_RULES['context-pressure'].settle,
      finding,
      fixingSince: FIXED_AT,
      now: new Date(FIXED_AT.getTime() + days * DAY_MS),
      configChange: null,
    });
    const saidOf = (afterFix: readonly UsageRun[]) => {
      const settling = contextPressureSettling({
        station: STATION,
        afterFix,
        finding,
        scope,
      });

      return settled(settling, (each) => ({
        percent: each.measure.value,
        limit: each.measure.threshold,
        runs: each.runs,
        afterFix: isAfterFix(each),
      }));
    };

    observe('said', saidOf(runs));
    observe('reverse', saidOf([...runs].reverse()));
  }),
  ...saidInAnyOrder('3 of the first 10 runs that count at 60% or more'),
});
