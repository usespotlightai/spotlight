// What the before and after verdict on a pattern's merged config change counts.
//
//   merged on day 10, taken on day 13, corrected on days 11 and 14, judged on day 40 // → 1 correction in the runs of days 13 to 38
//   the same, looked at on day 25                                                    // → 1 in the runs of days 13 to 18
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { RunCountsPort } from '@maintenance/application/ports/run-counts.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aSearchedPattern,
  memberOf,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const DAY_MS = 24 * 60 * 60_000;
const START = Date.parse('2026-09-01T10:00:00.000Z');
const day = (days: number): Date => new Date(START + days * DAY_MS);

const MERGED_ON = 10;
const WINDOW_DAYS = 28;
// A run counts as corrected or not only once a person had a week to correct it.
const CORRECTED_WITHIN_DAYS = 7;

// The station runs evenly from day 9 on, and most runs of that day were corrected.
const RUNS_FROM = 9;
const RUNS_A_DAY = 50;
const CORRECTED_BEFORE = 40;

const runsBetween = (from: number, to: number): number =>
  Math.max(0, to - Math.max(RUNS_FROM, from)) * RUNS_A_DAY;

const TAKEN = {
  'of an unknown config': null,
  'taken as it merged': 10,
  'taken on day 13': 13,
  'taken on day 20': 20,
  'taken on day 41': 41,
} as const;
const TAKEN_NAMES = [
  'of an unknown config',
  'taken as it merged',
  'taken on day 13',
  'taken on day 20',
  'taken on day 41',
] as const satisfies readonly (keyof typeof TAKEN)[];

type Taken = (typeof TAKEN_NAMES)[number];

const CORRECTED = [9.5, 11, 12, 14, 19, 22, 37, 39] as const;
const LOOKED = [25, 38, 45] as const;

type Corrected = (typeof CORRECTED)[number];
type Looked = (typeof LOOKED)[number];

interface History {
  readonly taken: Taken;
  // The days it was corrected on, in the order Spotlight takes them in.
  readonly corrected: readonly Corrected[];
  readonly looked: Looked;
}

const HISTORIES = TAKEN_NAMES.flatMap((taken): readonly History[] =>
  LOOKED.filter((looked) => looked >= (TAKEN[taken] ?? 0)).flatMap((looked) =>
    sequences<Corrected>(
      CORRECTED.filter((each) => each <= looked),
      3,
    ).map((corrected) => ({ taken, corrected, looked })),
  ),
);

const mergedOf = (taken: Taken): Pattern => {
  const takenOn = TAKEN[taken];

  return Array.from({ length: CORRECTED_BEFORE - 3 }, (_, nth) =>
    memberOf(`before_${nth}`, `task_${nth}`, day(9)),
  )
    .reduce(
      (pattern, each) => pattern.joined(each, true),
      aSearchedPattern('pattern_1', day(9)),
    )
    .configChangeMerged({
      pullRequest: PullRequestUrl.of('https://github.com/acme/config/pull/1'),
      files: null,
      mergedAt: day(MERGED_ON),
      basedOn: null,
      fingerprint: takenOn === null ? null : 'config_fix',
      liveSince: takenOn === null ? null : day(takenOn),
    });
};

const MERGED: Readonly<Record<Taken, Pattern>> = {
  'of an unknown config': mergedOf('of an unknown config'),
  'taken as it merged': mergedOf('taken as it merged'),
  'taken on day 13': mergedOf('taken on day 13'),
  'taken on day 20': mergedOf('taken on day 20'),
  'taken on day 41': mergedOf('taken on day 41'),
};

const stationRuns = partial<RunCountsPort>({
  atStation: async (_station, windows) =>
    windows.map(({ from, to }) =>
      Math.round(
        runsBetween(
          (from.getTime() - START) / DAY_MS,
          (to.getTime() - START) / DAY_MS,
        ),
      ),
    ),
});

oracleProperty({
  id: 'maintenance-change-counts',
  law: {
    statement:
      'The verdict on the merged config change of a pattern’s search compares its corrections and its station’s runs of the four weeks before the merge with those since the station took the change, until four weeks after the merge. Neither a correction nor a run from between the merge and then counts on either side, at the end of the four weeks or for an early verdict that it helped. Spotlight counts from the merge when it does not know the config. Before the four weeks are over it counts only runs that had a week to be corrected.',
    authority:
      "follow-through.service.spec.ts: 'records on its sweep a before/after verdict once four weeks passed since the merge, from the pattern’s corrections per run of its station', 'judges a decisive drop on the hourly sweep, on runs old enough to have been corrected' and 'counts neither corrections nor runs from before the station took the change'. CORRECTION_LAG_MS: 'a run counts as corrected or not this long after it'.",
    limits:
      'Most runs before the merge were corrected and few after it were, so an early look always finds that the change helped once enough runs count; what the counts say is in the unit tests of the verdict, and what a verdict does to the pattern in the oracle of fix recurrences. The station always took the change before Spotlight looks: until Spotlight sees that, it counts from when it heard of the merge. An early verdict that the change made it worse counts also the runs of the week before the station took it, and no history has one. The four weeks run from the merge, so a change taken late has a short time after it, and one taken after them has no run to count. Nothing happens at the very moment the station takes the change. Only a pattern of corrections: a usage pattern’s runs are read by its signal.',
  },
  owns: [
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.changeJudged',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.changeJudgedEarly',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.recurrencesBetween',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.changeCountsSince',
  ],
  histories: HISTORIES,
  label: ({ taken, corrected, looked }) =>
    `${taken}, corrected on days ${corrected.join(', ')}, looked at on day ${looked}`,
  resolve: (history: History) => history,
  model: ({ taken, corrected, looked }) => {
    const ends = MERGED_ON + WINDOW_DAYS;
    const over = looked >= ends;
    const since = TAKEN[taken] ?? MERGED_ON;
    const until = over ? ends : looked;
    const runs = runsBetween(
      since,
      over ? ends : looked - CORRECTED_WITHIN_DAYS,
    );

    return !over && runs === 0
      ? null
      : {
          before: {
            count:
              CORRECTED_BEFORE +
              corrected.filter((each) => each < MERGED_ON).length,
            runs: runsBetween(MERGED_ON - WINDOW_DAYS, MERGED_ON),
          },
          after: {
            count: corrected.filter((each) => each > since && each < until)
              .length,
            runs,
          },
        };
  },
  driver: noting(async ({ taken, corrected, looked }, observe) => {
    let pattern = corrected.reduce(
      (found, on, nth) =>
        found.joined(memberOf(`later_${nth}`, 'task_9', day(on)), true),
      MERGED[taken],
    );
    const following = new FollowThrough(
      partial<PatternRepository>({
        fixing: async () => [],
        resolvedBySearch: async () => [],
        afterEndedSearches: async () => [],
        awaitingChangeVerdict: async () => [pattern],
        filedToTasks: async () => [],
        closedInTasks: async () => [],
        save: async (saved) => {
          pattern = saved;
        },
      }),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      partial<LinesPort>({ all: async () => [] }),
      partial({}),
      stationRuns,
      partial({}),
      partial({}),
      { now: () => day(looked), sleep: async () => {} },
      { inTransaction: (work) => work() },
      partial({}),
    );

    await following.processDue();

    const verdict = pattern.searchFix?.verdict ?? null;

    observe(
      'verdict',
      verdict && { before: verdict.before, after: verdict.after },
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'verdict',
      'counts since the station took the change',
      seen(observations, 'verdict'),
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
      name: 'it counts nothing',
      law: 'counts since the station took the change',
      history: { enumerated: 0 },
      corrupt: saying('verdict', {
        before: { count: 0, runs: 0 },
        after: { count: 0, runs: 0 },
      }),
    },
  ],
});
