// When a station's runs look up what a later call gives them anyway, and when a fix of that worked.
//
//   10 of 20 runs search what a file names later  // → found, 50%
//   after a fix, 10 runs without that search      // → under
import type { WastedLookup } from '@maintenance/domain/aggregates/run-digest.aggregate';
import {
  wastedOrderFindings,
  wastedOrderSettling,
} from '@maintenance/domain/services/usage-detectors/wasted-order';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { RunWastedLookups } from '@maintenance/domain/value-objects/wasted-lookups-run';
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

const SEARCH: WastedLookup = {
  lookupKind: 'search',
  lookupTool: 'Grep',
  lookupTarget: 'UserService',
  lookupStep: 4,
  laterTool: 'Read',
  laterKey: 'repo/AGENTS.md',
  laterStep: 19,
  calls: 14,
  cost: null,
  example: 'UserService lives in repo/src/services/user.ts',
};

const READ: WastedLookup = {
  ...SEARCH,
  lookupKind: 'read',
  lookupTool: 'Read',
  lookupTarget: 'repo/src/config.ts',
};

// What the runs looked up first. A run that could not be read has nothing.
const LOOKED_UP = {
  nothing: [],
  search: [SEARCH],
  read: [READ],
  both: [SEARCH, READ],
  'not read': null,
} as const satisfies Record<string, readonly WastedLookup[] | null>;

type Kind = keyof typeof LOOKED_UP;

const KINDS = [
  'nothing',
  'search',
  'read',
  'both',
  'not read',
] as const satisfies readonly Kind[];

const said = (finding: UsageFinding) => ({
  lookup: factOf(finding, 'Lookup'),
  percent: finding.measure.value,
  limit: finding.measure.threshold,
  afterFix: isAfterFix(finding),
  shownBy: factOf(finding, 'Runs that show it')?.split(' ')[0],
  runs: finding.runs,
  tasks: finding.tasks,
  notRead: Number(factOf(finding, 'Runs not read')?.split(' ')[0] ?? 0),
});

const FOURTEEN_DAYS_AGO = NOW.getTime() - 14 * DAY_MS;

// Ten runs that searched, at another time than the others.
const OTHERS = {
  'no others': null,
  'ten searches just before the 14 days': FOURTEEN_DAYS_AGO - 11,
  'ten searches as the 14 days begin': FOURTEEN_DAYS_AGO,
  'ten searches after now': NOW.getTime() + 1,
} as const;
const OTHER_NAMES = [
  'no others',
  'ten searches just before the 14 days',
  'ten searches as the 14 days begin',
  'ten searches after now',
] as const;

// The runs take turns on so many tasks, or the first ten are all on one of four.
const TASKS = ['2 tasks', '4 tasks', '4 tasks, the first ten on one'] as const;

const taskAt = (index: number, tasks: (typeof TASKS)[number]): number => {
  if (tasks === '2 tasks') {
    return index % 2;
  }

  return tasks === '4 tasks' || index >= 10 ? index % 4 : 0;
};

oracleProperty({
  id: 'maintenance-wasted-order',
  law: {
    statement:
      'A lookup is found when it comes before the call that gives the same thing in half or more of the last 30 runs of the last 14 days, on 3 or more tasks, from 10 runs on 3 tasks. The lookup most runs show comes first. It says how many runs since the first of them could not be read.',
    authority:
      "wasted-order.ts, in its finding: 'That is …% of the runs, on … tasks. The limit is 50% of the runs. … more runs could not be read, so the share leaves them out.' The window of 30 runs and 14 days, and the order, are the code's own. The generated test it replaces: 'finds a pair exactly when it is in 50% or more of a window of 10 or more runs on 3 or more tasks, on 3 or more tasks itself, whatever the order of the runs'.",
    limits:
      'Two lookups, where at most five are listed. Of runs that begin at the same moment, the one with the lesser id is taken as the earlier. The wording, costs and examples are left to wasted-order.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/wasted-order.ts#wastedOrderFindings',
    'src/contexts/maintenance/domain/services/usage-detectors/wasted-order.ts#foundIn',
    'src/contexts/maintenance/domain/services/usage-detectors/wasted-order.ts#shownPairsOf',
    'src/contexts/maintenance/domain/services/usage-detectors/wasted-order.ts#meetsEvidence',
    'src/contexts/maintenance/domain/services/usage-detectors/wasted-order.ts#inStartOrder',
    'src/contexts/maintenance/domain/services/usage-detectors/run-window.ts#countFrom',
    'src/contexts/maintenance/domain/services/usage-detectors/run-window.ts#placeOf',
  ],
  histories: blocksOf(KINDS, [1, 9, 11, 21], 2).flatMap((blocks) =>
    OTHER_NAMES.flatMap((others) =>
      TASKS.map((tasks) => ({ blocks, others, tasks, began: 'apart' })).concat(
        others === 'no others'
          ? [{ blocks, others, tasks: '4 tasks', began: 'together' }]
          : [],
      ),
    ),
  ),
  label: ({ blocks, others, tasks, began }) =>
    `${told(blocks)}; ${others}; ${tasks}; began ${began}`,
  resolve: (history) => history,
  model: ({ blocks, others, tasks }) => {
    const since = others === 'ten searches as the 14 days begin' ? 10 : 0;
    const all = [
      ...kindsIn<Kind>([[since, 'search']]).map((kind, index) => ({
        kind,
        task: index % 4,
      })),
      ...kindsIn(blocks).map((kind, index) => ({
        kind,
        task: taskAt(index, tasks),
      })),
    ];
    const read = all.filter((each) => each.kind !== 'not read').slice(-30);

    if (read.length < 10 || new Set(read.map((each) => each.task)).size < 3) {
      return [];
    }

    // On as many runs, the read comes before the search.
    return [
      { lookup: 'repo/src/config.ts', kind: 'read' },
      { lookup: 'Grep "UserService"', kind: 'search' },
    ]
      .flatMap(({ lookup, kind }) => {
        const shown = read.filter((each) => [kind, 'both'].includes(each.kind));

        return shown.length * 2 >= read.length &&
          new Set(shown.map((each) => each.task)).size >= 3
          ? [
              {
                lookup,
                percent: Math.round((shown.length / read.length) * 100),
                limit: 50,
                afterFix: false,
                shownBy: String(shown.length),
                runs: read.length,
                tasks: new Set(read.map((each) => each.task)).size,
                notRead: all.length - all.indexOf(read[0]) - read.length,
              },
            ]
          : [];
      })
      .sort((a, b) => Number(b.shownBy) - Number(a.shownBy));
  },
  driver: noting(({ blocks, others, tasks, began }, observe) => {
    const at = OTHERS[others];
    const kinds = kindsIn(blocks);
    const runs: RunWastedLookups[] = [
      ...(at === null
        ? []
        : Array.from({ length: 10 }, (_, index) => ({
            ...identityOf(index, `task_${index % 4}`, new Date(at + index)),
            agentFingerprint: null,
            pairs: LOOKED_UP.search,
          }))),
      ...kinds.map((kind, index) => ({
        ...identityOf(
          10 + index,
          `task_${taskAt(index, tasks)}`,
          began === 'together'
            ? NOW
            : new Date(NOW.getTime() - (kinds.length - 1 - index) * MINUTE_MS),
        ),
        agentFingerprint: null,
        pairs: LOOKED_UP[kind],
      })),
    ];

    observeInAnyOrder(
      observe,
      (inOrder) =>
        wastedOrderFindings({
          station: STATION,
          read: { kind: 'read', runs: inOrder(runs) },
          now: NOW,
        }),
      (found) =>
        found.kind === 'measured' ? found.findings.map(said) : found.kind,
    );
  }),
  ...saidInAnyOrder('half of the last 30 runs, on 3 tasks'),
});

const FIXED_AT = new Date(NOW.getTime() - 40 * DAY_MS);
const BOUND_DAYS = 28;

const FIXED = {
  search: { pairs: LOOKED_UP.search, agentFingerprint: 'config_new' },
  read: { pairs: LOOKED_UP.read, agentFingerprint: 'config_new' },
  'not read': { pairs: null, agentFingerprint: 'config_new' },
  'search on the old config': {
    pairs: LOOKED_UP.search,
    agentFingerprint: 'config_old',
  },
  'search on no known config': {
    pairs: LOOKED_UP.search,
    agentFingerprint: null,
  },
} as const satisfies Record<
  string,
  Pick<RunWastedLookups, 'pairs' | 'agentFingerprint'>
>;
const FIXED_KINDS = [
  'search',
  'read',
  'not read',
  'search on the old config',
  'search on no known config',
] as const satisfies readonly (keyof typeof FIXED)[];

const DAYS_SINCE_FIX = [27, 28] as const;
const THIRD_TASK = ['every third run', 'the last run', 'no run'] as const;

// One after the other from the fix on, the first as it was fixed, the last just after the 28 days, or all at the same moment.
const BEGAN = [
  'after the fix',
  'from the fix on',
  'to after the 28 days',
  'together',
] as const;

const FOUND_ON = ['config_old', null] as const;

const taskAfter = (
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
  id: 'maintenance-wasted-order-settling',
  law: {
    statement:
      'A fix of a wasted lookup is judged on the first runs that could be read and began after it, up to 28 days later, once there are 10 or more on 3 or more tasks: it did not work when half or more of them still show the lookup. Only runs on another agent config count, or every run where the finding knows none. When the 28 days pass without such runs, nothing can be said of it. A finding says how many of the runs that count, up to the last one judged, could not be read.',
    authority:
      "wasted-order.spec.ts: 'gives up as incomparable when 28 days after the fix pass without such a window, or the digests could not be read', 'counts every run after the fix when the finding saw no agent config', and 'waits for another task once it has 10 runs on fewer than 3 tasks'. The rule is stated nowhere else.",
    limits:
      'One lookup. The finding that was fixed has the limit of 50%. Of runs that begin at the same moment, the one with the lesser id is taken as the earlier.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/wasted-order.ts#wastedOrderSettling',
    'src/contexts/maintenance/domain/services/usage-detectors/wasted-order.ts#settleWindowOf',
    'src/contexts/maintenance/domain/services/usage-detectors/wasted-order.ts#waitingOf',
    'src/contexts/maintenance/domain/services/usage-detectors/run-window.ts#countThrough',
  ],
  histories: blocksOf(FIXED_KINDS, [1, 5, 10], 2).flatMap((blocks) =>
    DAYS_SINCE_FIX.flatMap((days) =>
      THIRD_TASK.flatMap((thirdTask) =>
        BEGAN.filter(
          (began) =>
            began === 'after the fix' || thirdTask === 'every third run',
        ).flatMap((began) =>
          FOUND_ON.map((foundOn) => ({
            blocks,
            days,
            thirdTask,
            began,
            foundOn,
          })),
        ),
      ),
    ),
  ),
  label: ({ blocks, days, thirdTask, began, foundOn }) =>
    `${told(blocks)}, ${began}; ${days} days after the fix, ${thirdTask} on the third task, found on ${foundOn ?? 'no config'}`,
  resolve: (history) => history,
  model: ({ blocks, days, thirdTask, began, foundOn }) => {
    const kinds = kindsIn(blocks);
    const counted = kinds
      .map((kind, index) => ({
        kind,
        task: taskAfter(index, kinds.length, thirdTask),
        inTime:
          !(began === 'from the fix on' && index === 0) &&
          !(began === 'to after the 28 days' && index === kinds.length - 1),
      }))
      .filter(
        (each) =>
          each.inTime && (foundOn === null || !each.kind.includes('config')),
      );
    const read = counted.filter((each) => each.kind !== 'not read');
    const enough = read.findIndex(
      (_, index) =>
        index >= 9 &&
        new Set(read.slice(0, index + 1).map((each) => each.task)).size === 3,
    );

    if (enough === -1 && days >= BOUND_DAYS) {
      return { kind: 'incomparable' };
    }

    if (enough === -1) {
      return read.length >= 10
        ? { kind: 'waiting', runs: 10, for: 'another-task' }
        : {
            kind: 'waiting',
            runs: read.length,
            for: foundOn === null ? 'runs' : 'runs-on-new-config',
          };
    }

    const judged = read.slice(0, enough + 1);
    const shown = judged.filter((each) => each.kind.startsWith('search'));

    return shown.length * 2 < judged.length
      ? { kind: 'under' }
      : {
          kind: 'over',
          lookup: 'Grep "UserService"',
          percent: Math.round((shown.length / judged.length) * 100),
          limit: 50,
          afterFix: true,
          shownBy: String(shown.length),
          runs: judged.length,
          tasks: 3,
          notRead: counted
            .slice(0, counted.indexOf(judged[enough]))
            .filter((each) => each.kind === 'not read').length,
        };
  },
  driver: noting(({ blocks, days, thirdTask, began, foundOn }, observe) => {
    const kinds = kindsIn(blocks);
    const first = {
      'after the fix': 1,
      'from the fix on': 0,
      'to after the 28 days': BOUND_DAYS * DAY_MS - kinds.length + 2,
      together: 1,
    }[began];
    const runs: RunWastedLookups[] = kinds.map((kind, index) => ({
      ...identityOf(
        index,
        `task_${taskAfter(index, kinds.length, thirdTask)}`,
        new Date(
          FIXED_AT.getTime() + first + (began === 'together' ? 0 : index),
        ),
      ),
      ...FIXED[kind],
    }));
    const found = wastedOrderFindings({
      station: STATION,
      read: {
        kind: 'read',
        runs: Array.from({ length: 10 }, (_, index) => ({
          ...identityOf(
            100 + index,
            `task_${index % 3}`,
            new Date(FIXED_AT.getTime() - index * MINUTE_MS),
          ),
          agentFingerprint: foundOn,
          pairs: LOOKED_UP.search,
        })),
      },
      now: FIXED_AT,
    });

    if (found.kind !== 'measured') {
      throw new Error('ten searches are not found');
    }

    observeInAnyOrder(
      observe,
      (inOrder) =>
        wastedOrderSettling({
          station: STATION,
          finding: found.findings[0],
          read: { kind: 'read', runs: inOrder(runs) },
          progress: { runs: 0, tasks: null, waitingFor: 'runs' },
          fixingSince: FIXED_AT,
          now: new Date(FIXED_AT.getTime() + days * DAY_MS),
        }),
      (settling) => settled(settling, said),
    );
  }),
  ...saidInAnyOrder('the first 10 runs that count on 3 tasks'),
});
