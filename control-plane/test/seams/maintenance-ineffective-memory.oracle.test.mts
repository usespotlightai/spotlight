// When a memory does not help the runs it is briefed to.
//
//   3 of 10 runs succeed with it, 25 of 30 without  // → found
//   9 of 10 with it, 5 of 10 without                // → not found
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  bestCaseOf,
  ineffectiveMemoryFinding,
  runsBeforeOf,
} from '@maintenance/domain/services/usage-detectors/ineffective-memory';
import { CorrectedRuns } from '@maintenance/domain/value-objects/corrected-runs.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  UsageMemory,
  UsageRun,
} from '@maintenance/domain/value-objects/usage-run';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  blocksOf,
  DAY_MS,
  factOf,
  kindsIn,
  MINUTE_MS,
  NOW,
  observeInAnyOrder,
  saidInAnyOrder,
  STATION,
  told,
  usageRun,
} from './maintenance-usage-runs.mjs';

const APPROVED_AT = new Date(NOW.getTime() - 10 * DAY_MS);

const MEMORY: UsageMemory = {
  id: 'memory_pnpm',
  key: 'delivery/implementation/pnpm-in-web',
  body: 'Use pnpm, not npm, in the web folder.',
  standing: true,
  standingSince: APPROVED_AT,
};

const REACHES = {
  briefed: { briefed: [MEMORY.id], duringRun: [] },
  'read during the run': { briefed: [], duringRun: [MEMORY.id] },
  without: { briefed: [], duringRun: [] },
} as const;

const correctionOf = (run: UsageRun): Correction =>
  Correction.noted({
    id: CorrectionId.of(`corr_${run.runId.value}`),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    stationId: STATION.id,
    taskId: run.taskId,
    runId: run.runId,
    source: 'sent-back',
    key: `note:${run.runId.value}`,
    text: 'Use pnpm here.',
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: 1,
    author: UserId.of('user_1'),
    at: run.beganAt,
  });

const findingOf = (input: {
  readonly memory?: UsageMemory;
  readonly runs: readonly UsageRun[];
  readonly before?: readonly UsageRun[];
  readonly corrected?: readonly UsageRun[];
}): UsageFinding | null =>
  ineffectiveMemoryFinding({
    station: STATION,
    memory: input.memory ?? MEMORY,
    runs: input.runs,
    before: input.before ?? [],
    corrected: CorrectedRuns.of((input.corrected ?? []).map(correctionOf)),
  });

// What the runs with and without the memory came to, or nothing where it is not found.
const saidOf = (
  finding: UsageFinding | null,
): readonly (string | undefined)[] | null =>
  finding === null
    ? null
    : [
        'Succeeded with no correction when briefed with it',
        'Succeeded with no correction without it',
      ].map((label) => factOf(finding, label)?.split(' runs')[0]);

interface Share {
  readonly succeeded: number;
  readonly runs: number;
}

const Z_95 = 1.959963984540054;

// The bound of the 95% score interval: how far from what was seen the true share may lie, halving the distance until it no longer moves.
const boundOf = ({ succeeded, runs }: Share, end: 0 | 1): number => {
  const observed = succeeded / runs;
  let possible = observed;
  let impossible: number = end;

  for (let step = 0; step < 60; step += 1) {
    const share = (possible + impossible) / 2;

    if (
      Math.abs(observed - share) <=
      Z_95 * Math.sqrt((share * (1 - share)) / runs)
    ) {
      possible = share;
    } else {
      impossible = share;
    }
  }

  return possible;
};

// Newcombe's interval for a difference, its upper end: how much the memory adds at best.
const bestCase = (withIt: Share, without: Share): number => {
  const seenWith = withIt.succeeded / withIt.runs;
  const seenWithout = without.succeeded / without.runs;

  return (
    seenWith -
    seenWithout +
    Math.hypot(boundOf(withIt, 1) - seenWith, seenWithout - boundOf(without, 0))
  );
};

const waysToChoose = (chosen: number, of: number): number =>
  chosen < 0 || chosen > of
    ? 0
    : Array.from({ length: chosen }, (_, index) => index).reduce(
        (ways, index) => (ways * (of - index)) / (index + 1),
        1,
      );

// Fisher's exact test: of all ways to hand out the successes, the part that gives the runs with it as few or fewer.
const chanceOfAsFew = (withIt: Share, without: Share): number => {
  const succeeded = withIt.succeeded + without.succeeded;

  return (
    Array.from({ length: withIt.succeeded + 1 }, (_, given) => given).reduce(
      (ways, given) =>
        ways +
        waysToChoose(given, withIt.runs) *
          waysToChoose(succeeded - given, without.runs),
      0,
    ) / waysToChoose(succeeded, withIt.runs + without.runs)
  );
};

const isFound = (withIt: Share, without: Share): boolean => {
  if (withIt.runs < 10 || without.runs === 0) {
    return false;
  }

  const best = bestCase(withIt, without);

  return (
    (without.runs - without.succeeded >= 3 && best < 0.1) ||
    (without.runs >= 10 &&
      without.succeeded >= 3 &&
      best < 0 &&
      chanceOfAsFew(withIt, without) < 0.025)
  );
};

const toldShares = (withIt: Share, without: Share): string[] =>
  [withIt, without].map((each) => `${each.succeeded} of ${each.runs}`);

const sharesOf = (sizes: readonly number[]): Share[] =>
  sizes.flatMap((runs) =>
    Array.from({ length: runs + 1 }, (_, succeeded) => ({ succeeded, runs })),
  );

// What else there is: the runs that did not succeed succeeded after a correction, others read it during the run, others came before the last 60, or the briefed ones are all on one task.
const BESIDES = [
  'nothing else',
  'corrected instead of failed',
  'five read it during the run',
  'ten before the last 60',
  'on one task',
] as const;

oracleProperty({
  id: 'maintenance-ineffective-memory',
  law: {
    statement:
      'A memory is found not to help when, of the last 60 runs, 10 or more on 2 or more tasks were briefed with it, and at best, with 95% confidence, it adds under 10 points to how often runs succeed without a correction, while 3 or more runs without it did not. It is also found when even at best runs do worse with it, on 10 or more runs without it of which 3 or more succeeded, and Fisher’s exact test agrees at 2.5%. A run that only read it during the run is on neither side.',
    authority:
      "ineffective-memory.ts: 'at best it adds under 10 points, while the runs without it failed often enough that it had room to help', 'even at best they succeed less often with it, on as many runs without it as with it, which succeeded often enough to show it, and the exact test agrees', and 'A run counts only when it succeeded with no correction first'. The generated test it replaces: 'reports a memory only when it helps by less than 10 points with room to help, or surely makes runs worse, whatever the runs'.",
    limits:
      'The intervals are computed here in another way, by halving and by counting. The wording and examples are left to ineffective-memory.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#ineffectiveMemoryFinding',
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#comparisonOf',
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#helpsTooLittle',
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#makesWorse',
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#wilsonInterval',
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#differenceInterval',
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#exactLowerTail',
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#judgeable',
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#shareOf',
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#succeededUncorrected',
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#lastWindowOf',
  ],
  histories: sharesOf([9, 10, 20]).flatMap((withIt) =>
    sharesOf([0, 1, 3, 9, 10, 30]).flatMap((without) =>
      BESIDES.map((besides) => ({ withIt, without, besides })),
    ),
  ),
  label: ({ withIt, without, besides }) =>
    `${toldShares(withIt, without).join(' with it, ')} without; ${besides}`,
  resolve: (history) => history,
  model: ({ withIt, without, besides }) =>
    besides !== 'on one task' && isFound(withIt, without)
      ? toldShares(withIt, without)
      : null,
  driver: noting(({ withIt, without, besides }, observe) => {
    const described = (['briefed', 'without'] as const)
      .flatMap((reach) => {
        const { succeeded, runs } = reach === 'briefed' ? withIt : without;

        return Array.from({ length: runs }, (_, index) => ({
          reach,
          succeeded: index < succeeded,
          corrected: false,
        }));
      })
      .map((each) =>
        besides === 'corrected instead of failed'
          ? { ...each, succeeded: true, corrected: !each.succeeded }
          : each,
      );
    const others =
      besides === 'ten before the last 60'
        ? [
            // They fail with it, and never without, so they would tell.
            ...Array.from({ length: 10 }, (_, index) => ({
              reach:
                index % 2 === 0 ? ('briefed' as const) : ('without' as const),
              succeeded: index % 2 === 1,
              corrected: false,
            })),
            ...Array.from({ length: 60 - described.length }, () => ({
              reach: 'read during the run' as const,
              succeeded: false,
              corrected: false,
            })),
          ]
        : Array.from(
            { length: besides === 'five read it during the run' ? 5 : 0 },
            () => ({
              reach: 'read during the run' as const,
              succeeded: true,
              corrected: false,
            }),
          );
    const all = [...others, ...described];
    const runs = all.map((each, index) => ({
      ...each,
      run: usageRun(
        index,
        besides === 'on one task' ? 'task_1' : `task_${index % 2}`,
        new Date(NOW.getTime() - (all.length - index) * MINUTE_MS),
        {
          succeeded: each.succeeded,
          memories: REACHES[each.reach],
          agentFingerprint: null,
        },
      ),
    }));
    const corrected = runs
      .filter((each) => each.corrected)
      .map((each) => each.run);
    const given = runs.map((each) => each.run);

    observeInAnyOrder(
      observe,
      (inOrder) =>
        findingOf({ runs: inOrder(given), corrected: inOrder(corrected) }),
      saidOf,
    );
  }),
  ...saidInAnyOrder('at best under 10 points, or surely worse'),
});

const THIRTY_DAYS_EARLIER = APPROVED_AT.getTime() - 30 * DAY_MS;

// The runs from before the memory was approved.
const BEFORE_KINDS = [
  'succeeded',
  'failed',
  'failed on another setup',
  'failed on no known setup',
  'failed and read it',
  'failed 30 days before',
  'failed more than 30 days before',
  'failed since it was approved',
] as const;

const NOT_COMPARED = [
  'failed on another setup',
  'failed on no known setup',
  'failed and read it',
  'failed more than 30 days before',
  'failed since it was approved',
] as const satisfies readonly (typeof BEFORE_KINDS)[number][];

const beganOf = (
  kind: (typeof BEFORE_KINDS)[number],
  index: number,
): number => {
  if (kind === 'failed since it was approved') {
    return APPROVED_AT.getTime();
  }
  if (kind === 'failed 30 days before') {
    return THIRTY_DAYS_EARLIER;
  }

  return kind === 'failed more than 30 days before'
    ? THIRTY_DAYS_EARLIER - 1
    : APPROVED_AT.getTime() - DAY_MS + index;
};

const SINCE = [0, 1, 9, 10] as const;
const JUDGED = ['standing', 'withdrawn', 'briefed on one task'] as const;
const WITH_IT: Share = { succeeded: 5, runs: 20 };

oracleProperty({
  id: 'maintenance-memory-runs-before',
  law: {
    statement:
      'A memory with 10 or more runs without it since it was approved is judged on those alone. With fewer, the last 60 runs of the 30 days before it was approved count too, on an agent setup that the briefed runs ran on and without the memory. A memory that no longer stands, or was briefed on one task only, is not judged and asks for none.',
    authority:
      "ineffective-memory.ts: 'A memory that reaches (nearly) every run at its station leaves too few runs without it since it was approved to compare with, so it is compared with the station's runs from before it was approved instead … Only runs on the very agent setup the briefed runs ran on count …, from the 30 days before the memory was approved'. That at most 60 of them count is the code's own. The generated test it replaces: 'leaves the verdict to the runs since it was approved once 10 of them went without it'.",
    limits:
      'Of 20 runs briefed with it, 5 succeeded. The runs since it was approved without it all failed, or all succeeded.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#runsBeforeAt',
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#runsBeforeOf',
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#withoutBefore',
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#withoutSince',
  ],
  histories: blocksOf(BEFORE_KINDS, [3, 40], 2).flatMap((before) =>
    SINCE.flatMap((since) =>
      [true, false].flatMap((sinceSucceeded) =>
        JUDGED.filter((memory) => memory === 'standing' || sinceSucceeded).map(
          (memory) => ({ before, since, sinceSucceeded, memory }),
        ),
      ),
    ),
  ),
  label: ({ before, since, sinceSucceeded, memory }) =>
    `${memory}: ${told(before)} before; ${since} without it since, ${sinceSucceeded ? 'all' : 'none'} succeeded`,
  resolve: (history) => history,
  model: ({ before, since, sinceSucceeded, memory }) => {
    if (memory !== 'standing') {
      return { asksForRunsBefore: false, found: null };
    }

    const compared = kindsIn(before).filter(
      (kind) => !NOT_COMPARED.some((each) => each === kind),
    );
    // Those of 30 days before came first.
    const last = [
      ...compared.filter((kind) => kind === 'failed 30 days before'),
      ...compared.filter((kind) => kind !== 'failed 30 days before'),
    ].slice(-60);
    const earlier = since >= 10 ? [] : last;
    const without = {
      succeeded:
        earlier.filter((kind) => kind === 'succeeded').length +
        (sinceSucceeded ? since : 0),
      runs: earlier.length + since,
    };

    return {
      asksForRunsBefore: since < 10,
      found: isFound(WITH_IT, without) ? toldShares(WITH_IT, without) : null,
    };
  },
  driver: noting(({ before, since, sinceSucceeded, memory }, observe) => {
    // The first of them began as the memory was approved.
    const runs = [
      ...Array.from({ length: since }, () => ({
        succeeded: sinceSucceeded,
        memories: REACHES.without,
      })),
      ...Array.from({ length: WITH_IT.runs }, (_, index) => ({
        succeeded: index < WITH_IT.succeeded,
        memories: REACHES.briefed,
      })),
    ].map((change, index) =>
      usageRun(
        index,
        `task_${memory === 'briefed on one task' && index >= since ? 'one' : index % 2}`,
        new Date(APPROVED_AT.getTime() + index * MINUTE_MS),
        change,
      ),
    );
    const earlier = kindsIn(before).map((kind, index) =>
      usageRun(
        100 + index,
        `task_${index % 2}`,
        new Date(beganOf(kind, index)),
        {
          succeeded: kind === 'succeeded',
          memories:
            REACHES[
              kind === 'failed and read it' ? 'read during the run' : 'without'
            ],
          agentFingerprint:
            kind === 'failed on no known setup'
              ? null
              : kind === 'failed on another setup'
                ? 'config_other'
                : 'config_old',
        },
      ),
    );
    const judged = { ...MEMORY, standing: memory !== 'withdrawn' };

    observeInAnyOrder(
      observe,
      (inOrder) => ({
        asks: runsBeforeOf(judged, inOrder(runs)),
        finding: findingOf({
          memory: judged,
          runs: inOrder(runs),
          before: inOrder(earlier),
        }),
      }),
      ({ asks, finding }) => ({
        asksForRunsBefore: asks !== null,
        found: saidOf(finding),
      }),
    );
  }),
  ...saidInAnyOrder('the runs before only while fewer than 10 came since'),
});

// A best case in hundredths of a point, from all points lower to just under 10 higher.
const BEST_CASES = Array.from(
  { length: 3667 },
  (_, index) => index * 3 - 10_000,
);

const HALF_TO_THE_BOUND = 'at most the bound, by 0.1 point at most';

oracleProperty({
  id: 'maintenance-memory-best-case',
  law: {
    statement:
      'The best case of a memory is told in tenths of a point, higher or lower. It never claims more than the bound, and at most 0.1 point less.',
    authority:
      "ineffective-memory.spec.ts: 'stays under the threshold at its edge, and says which way it goes'. The generated test it replaces: 'never claims more than the bound, and understates it by at most 0.1 point, on either side'.",
    limits: 'Bounds in hundredths of a point.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/ineffective-memory.ts#bestCaseOf',
  ],
  histories: BEST_CASES,
  label: (hundredths) => `${hundredths / 100} points`,
  resolve: (hundredths) => hundredths,
  // Both tenths next to the bound, towards none; a bound on a tenth may be told as itself.
  model: (hundredths) => {
    const most = Math.floor(Math.abs(hundredths) / 10);
    const least = Math.max(0, Math.ceil(Math.abs(hundredths) / 10) - 1);

    return [...new Set([least, most])].map((tenths) =>
      tenths === 0
        ? 'No difference'
        : `${Math.floor(tenths / 10)}.${tenths % 10} points ${hundredths > 0 ? 'higher' : 'lower'}`,
    );
  },
  driver: noting((hundredths, observe) => {
    observe('best case', bestCaseOf(hundredths / 10_000));
  }),
  check: (_history, observations, allowed): Verdict => {
    const shown = seen(observations, 'best case');

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs(
        'best case',
        HALF_TO_THE_BOUND,
        shown,
        allowed.find((each) => each === shown) ?? allowed[0],
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it claims more than the bound',
      law: HALF_TO_THE_BOUND,
      history: { enumerated: 1 },
      corrupt: saying('best case', '99.9 points higher'),
    },
  ],
});
