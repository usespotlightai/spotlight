// When a station's runs spend too much of their time in setup, and when a fix of that worked.
//
//   10 runs, half of their time in setup  // → found, 50%
//   after a fix, 10 fast runs             // → under
import {
  slowSetupFindings,
  slowSetupSettling,
} from '@maintenance/domain/services/usage-detectors/slow-setup';
import type {
  SetupRun,
  SetupTime,
} from '@maintenance/domain/value-objects/setup-time';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { oracleProperty } from '@tanstack/oracles';

import { noting } from './histories';
import {
  blocksOf,
  DAY_MS,
  isAfterFix,
  factOf,
  identityOf,
  kindsIn,
  MINUTE_MS,
  NOW,
  observeInAnyOrder,
  saidInAnyOrder,
  settled,
  STATION,
  told,
} from './maintenance-usage-runs.mjs';

// The percent of its time that a run spends in setup, or nothing where it was not timed.
const SHARES = {
  fast: 10,
  'just under half': 49.9,
  half: 50,
  slow: 80,
  'not timed': null,
} as const;

type Kind = keyof typeof SHARES;

const KINDS = [
  'fast',
  'just under half',
  'half',
  'slow',
  'not timed',
] as const satisfies readonly Kind[];

const setupOf = (kind: Kind): SetupTime | null => {
  const percent = SHARES[kind];

  return percent === null
    ? null
    : { setupMs: percent * 1000, wallMs: 100_000, steps: [] };
};

const sharesOf = (kinds: readonly Kind[]): number[] =>
  kinds.flatMap((kind) => SHARES[kind] ?? []);

// As many runs are at or under it as at or over it.
const middleOf = (shares: readonly number[]): number => {
  const sorted = [...shares].sort((a, b) => a - b);
  const lower = sorted[Math.ceil(sorted.length / 2) - 1] ?? 0;
  const upper = sorted[Math.floor(sorted.length / 2)] ?? 0;

  return (lower + upper) / 2;
};

const said = (finding: UsageFinding) => ({
  percent: finding.measure.value,
  limit: finding.measure.threshold,
  afterFix: isAfterFix(finding),
  runs: finding.runs,
  tasks: finding.tasks,
  notTimed: Number(factOf(finding, 'Runs not timed')?.split(' ')[0] ?? 0),
});

const FOURTEEN_DAYS_AGO = NOW.getTime() - 14 * DAY_MS;

// Ten slow runs at another time than the others.
const OTHERS = {
  'no others': null,
  'ten slow just before the 14 days': FOURTEEN_DAYS_AGO - 1,
  'ten slow as the 14 days begin': FOURTEEN_DAYS_AGO,
  'ten slow after now': NOW.getTime() + 1,
} as const;
const OTHER_NAMES = [
  'no others',
  'ten slow just before the 14 days',
  'ten slow as the 14 days begin',
  'ten slow after now',
] as const;

const TASKS = [2, 3] as const;

oracleProperty({
  id: 'maintenance-slow-setup',
  law: {
    statement:
      'Slow setup is found when the last 20 timed runs of the last 14 days spend half or more of their time in setup, median, from 10 runs on 3 tasks. It says how many runs since the first of them were not timed.',
    authority:
      "slow-setup.ts, in the task it files: 'The pattern settles when those runs spend less than 50% of their time in setup, median', and in its finding: '… more runs never reached the agent or could not be read, so the median leaves them out'. The window of 20 runs and 14 days is the code's own.",
    limits:
      'Every run takes as long. Of runs that begin at the same moment, the one with the lesser id is taken as the earlier. The wording, the steps and the examples are left to slow-setup.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/slow-setup.ts#slowSetupFindings',
    'src/contexts/maintenance/domain/services/usage-detectors/slow-setup.ts#medianOf',
    'src/contexts/maintenance/domain/services/usage-detectors/slow-setup.ts#meetsEvidence',
    'src/contexts/maintenance/domain/services/usage-detectors/slow-setup.ts#inStartOrder',
    'src/contexts/maintenance/domain/services/usage-detectors/run-window.ts#countFrom',
    'src/contexts/maintenance/domain/services/usage-detectors/run-window.ts#placeOf',
  ],
  histories: blocksOf(KINDS, [1, 5, 9, 10, 20], 2).flatMap((blocks) =>
    OTHER_NAMES.flatMap((others) =>
      TASKS.filter((tasks) => tasks === 3 || others === 'no others')
        .map((tasks) => ({ blocks, others, tasks, began: 'apart' }))
        .concat(
          others === 'no others'
            ? [{ blocks, others, tasks: 3, began: 'together' }]
            : [],
        ),
    ),
  ),
  label: ({ blocks, others, tasks, began }) =>
    `${told(blocks)}; ${others}; ${tasks} tasks; began ${began}`,
  resolve: (history) => history,
  model: ({ blocks, others, tasks }) => {
    const kinds: Kind[] = [
      ...(others === 'ten slow as the 14 days begin'
        ? kindsIn<Kind>([[10, 'slow']])
        : []),
      ...kindsIn(blocks),
    ];
    let last: Kind[] = [];

    // From the last run back to the twentieth timed one.
    for (const kind of [...kinds].reverse()) {
      if (sharesOf(last).length < 20) {
        last = [kind, ...last];
      }
    }

    // Runs from before the first timed one are not left out: they came earlier.
    const shares = sharesOf(last);
    const since = last.findIndex((kind) => kind !== 'not timed');

    return shares.length >= 10 && tasks === 3 && middleOf(shares) >= 50
      ? {
          percent: Math.round(middleOf(shares)),
          limit: 50,
          afterFix: false,
          runs: shares.length,
          tasks: 3,
          notTimed: last.length - since - shares.length,
        }
      : null;
  },
  driver: noting(({ blocks, others, tasks, began }, observe) => {
    const at = OTHERS[others];
    const kinds = kindsIn(blocks);
    const runs: SetupRun[] = [
      ...(at === null
        ? []
        : Array.from({ length: 10 }, (_, index) => ({
            ...identityOf(
              index,
              `task_${index % tasks}`,
              new Date(at + (at < FOURTEEN_DAYS_AGO ? -index : index)),
            ),
            setup: setupOf('slow'),
          }))),
      ...kinds.map((kind, index) => ({
        ...identityOf(
          index + 10,
          `task_${index % tasks}`,
          began === 'together'
            ? NOW
            : new Date(NOW.getTime() - (kinds.length - 1 - index) * MINUTE_MS),
        ),
        setup: setupOf(kind),
      })),
    ];

    observeInAnyOrder(
      observe,
      (inOrder) =>
        slowSetupFindings({
          station: STATION,
          read: { kind: 'read', runs: inOrder(runs) },
          now: NOW,
        }),
      (detected) => {
        const findings =
          detected.kind === 'measured' ? detected.findings.map(said) : ['none'];

        return findings.length > 1 ? findings : (findings[0] ?? null);
      },
    );
  }),
  ...saidInAnyOrder('half of the time in setup, median of the last 20'),
});

const FIXED_AT = new Date(NOW.getTime() - 40 * DAY_MS);
const BOUND_DAYS = 28;

const DAYS_SINCE_FIX = [27, 28] as const;
const THIRD_TASK = ['every third run', 'the last run', 'no run'] as const;

// When the runs began: one after the other from the fix on, the first as it was fixed, the last just after the 28 days, or all at the same moment.
const BEGAN = [
  'after the fix',
  'from the fix on',
  'to after the 28 days',
  'together',
] as const;

const taskAt = (
  index: number,
  count: number,
  third: (typeof THIRD_TASK)[number],
): number => {
  if (third === 'every third run') {
    return index % 3;
  }

  return third === 'the last run' && index === count - 1 ? 2 : index % 2;
};

oracleProperty({
  id: 'maintenance-slow-setup-settling',
  law: {
    statement:
      'A fix of slow setup is judged on the first timed runs that began after it, up to 28 days later, once there are 10 or more on 3 or more tasks: it did not work when they spend half or more of their time in setup, median. When the 28 days pass without such runs, nothing can be said of it. A finding says how many runs up to the last of them were not timed.',
    authority:
      "slow-setup.ts, in the task it files: 'Spotlight reads the runs after the merge until it has 10 or more on 3 or more tasks, for up to 28 days. The pattern settles when those runs spend less than 50% of their time in setup, median, and opens again when they spend 50% or more.' slow-setup.spec.ts: 'counts no run after the settle bound'.",
    limits:
      'The finding that was fixed has the limit of 50%. Of runs that begin at the same moment, the one with the lesser id is taken as the earlier.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/slow-setup.ts#slowSetupSettling',
    'src/contexts/maintenance/domain/services/usage-detectors/slow-setup.ts#settleWindowOf',
    'src/contexts/maintenance/domain/services/usage-detectors/slow-setup.ts#waitingOf',
    'src/contexts/maintenance/domain/services/usage-detectors/run-window.ts#countThrough',
  ],
  histories: blocksOf(KINDS, [1, 5, 9, 10], 2).flatMap((blocks) =>
    DAYS_SINCE_FIX.flatMap((days) =>
      THIRD_TASK.flatMap((thirdTask) =>
        BEGAN.filter(
          (began) =>
            began === 'after the fix' || thirdTask === 'every third run',
        ).map((began) => ({ blocks, days, thirdTask, began })),
      ),
    ),
  ),
  label: ({ blocks, days, thirdTask, began }) =>
    `${told(blocks)}, ${began}; ${days} days after the fix, ${thirdTask} on the third task`,
  resolve: (history) => history,
  model: ({ blocks, days, thirdTask, began }) => {
    const kinds = kindsIn(blocks);
    const counted = kinds
      .map((kind, index) => ({
        kind,
        task: taskAt(index, kinds.length, thirdTask),
        inTime:
          !(began === 'from the fix on' && index === 0) &&
          !(began === 'to after the 28 days' && index === kinds.length - 1),
      }))
      .filter((each) => each.inTime);
    const timed = counted.filter((each) => each.kind !== 'not timed');
    const enough = timed.findIndex(
      (_, index) =>
        index >= 9 &&
        new Set(timed.slice(0, index + 1).map((each) => each.task)).size === 3,
    );

    if (enough === -1) {
      if (days >= BOUND_DAYS) {
        return { kind: 'incomparable' };
      }

      return timed.length >= 10
        ? { kind: 'waiting', runs: 10, for: 'another-task' }
        : { kind: 'waiting', runs: timed.length, for: 'runs' };
    }

    const judged = timed.slice(0, enough + 1);
    const middle = middleOf(sharesOf(judged.map((each) => each.kind)));
    const last = judged[judged.length - 1];

    return middle < 50
      ? { kind: 'under' }
      : {
          kind: 'over',
          percent: Math.round(middle),
          limit: 50,
          afterFix: true,
          runs: judged.length,
          tasks: 3,
          notTimed: counted
            .slice(0, counted.indexOf(last))
            .filter((each) => each.kind === 'not timed').length,
        };
  },
  driver: noting(({ blocks, days, thirdTask, began }, observe) => {
    const kinds = kindsIn(blocks);
    const atOf = (index: number): number => {
      if (began === 'from the fix on') {
        return FIXED_AT.getTime() + index;
      }
      if (began === 'together') {
        return FIXED_AT.getTime() + 1;
      }

      return began === 'to after the 28 days'
        ? FIXED_AT.getTime() + BOUND_DAYS * DAY_MS + (index - kinds.length + 2)
        : FIXED_AT.getTime() + index + 1;
    };
    const runs: SetupRun[] = kinds.map((kind, index) => ({
      ...identityOf(
        index,
        `task_${taskAt(index, kinds.length, thirdTask)}`,
        new Date(atOf(index)),
      ),
      setup: setupOf(kind),
    }));
    const found = slowSetupFindings({
      station: STATION,
      read: {
        kind: 'read',
        runs: Array.from({ length: 10 }, (_, index) => ({
          ...identityOf(
            100 + index,
            `task_${index % 3}`,
            new Date(FIXED_AT.getTime() - index * MINUTE_MS),
          ),
          setup: setupOf('slow'),
        })),
      },
      now: FIXED_AT,
    });
    const finding = found.kind === 'measured' ? found.findings[0] : undefined;

    if (finding === undefined) {
      throw new Error('slow runs are not found');
    }

    observeInAnyOrder(
      observe,
      (inOrder) =>
        slowSetupSettling({
          station: STATION,
          read: { kind: 'read', runs: inOrder(runs) },
          finding,
          progress: { runs: 0, tasks: null, waitingFor: 'runs' },
          fixingSince: FIXED_AT,
          now: new Date(FIXED_AT.getTime() + days * DAY_MS),
        }),
      (settling) => settled(settling, said),
    );
  }),
  ...saidInAnyOrder('the first 10 timed runs on 3 tasks'),
});
