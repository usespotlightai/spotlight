// What Flow says of how pull requests ship: the slowest types, how deep reviews go, and the slowest stage.
//
//   coding 1 day, review 3 days, merge 3 days  // → review is the worst stage
import type { Percentiles } from '@insights/domain/services/measures';
import {
  type FlowStageKind,
  shippingFrom,
  type Stage,
  STATION_STAGES,
  type Timed,
} from '@insights/domain/services/shipping';
import { ROUND_BUCKETS } from '@insights/domain/services/team-pull-requests';
import type { PullRequestType } from '@insights/domain/value-objects/pull-request-type';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const lasting = (days: number | null): Percentiles => ({
  p50: days,
  p75: days,
  p90: days,
  p95: days,
  count: days === null ? 0 : 1,
});

const DAYS: readonly (number | null)[] = [null, 0, 1, 3];
const TYPES = [
  'feature',
  'fix',
  'chore',
  'tests',
] as const satisfies readonly PullRequestType[];
const REVIEW = [
  'awaitingReview',
  'inReview',
  'awaitingMerge',
] as const satisfies readonly FlowStageKind[];

const stageOf = (kind: FlowStageKind, days: number | null): Stage<Timed> => ({
  kind,
  location: null,
  times: { all: { total: lasting(days), parts: null }, types: [] },
});

// Fixes went through the first and third stage only, taking other days than the rest.
const FIXED = [3, null, 1, null] as const;

const withFixes = (stage: Stage<Timed>, days: number | null): Stage<Timed> => ({
  ...stage,
  times: {
    ...stage.times,
    types: [{ type: 'fix', times: { total: lasting(days), parts: null } }],
  },
});

const judgedOf = (days: readonly (number | null)[]) => {
  const slowest = Math.max(...days.map((each) => each ?? -1));
  const worst = slowest < 0 ? -1 : days.findIndex((each) => each === slowest);

  return days.map((each, index) => ({
    ratio: slowest <= 0 ? 0 : (each ?? 0) / slowest,
    worst: index === worst,
  }));
};

oracleProperty({
  id: 'insights-shipping',
  law: {
    statement:
      'Types are listed slowest first, those never timed last and ties as they came. The shares of review rounds add up to all that merged. Each stage is drawn against the slowest one, which is the first of those that took longest, and no stage is where none was timed. A station’s longest part goes to the first on a tie, and to none without any time.',
    authority:
      "insights-shipping.response.dto.ts: 'At each percentile, the kinds in types by Spotlight’s opened to merged, slowest first; unmeasured last', 'The weeks in depth summed, for each number of review rounds', 'whether this is the longest stage in the layout for the same kind of pull request; the first one on a tie', 'the part that took longest at each percentile; queued first on a tie, none where no part took any time', and 'The most comments first'.",
    limits: 'One percentile.',
  },
  owns: [
    'src/contexts/insights/domain/services/shipping.ts#slowestFirstOf',
    'src/contexts/insights/domain/services/shipping.ts#slowerFirst',
    'src/contexts/insights/domain/services/shipping.ts#roundsCountsOf',
    'src/contexts/insights/domain/services/shipping.ts#depthTotalsOf',
    'src/contexts/insights/domain/services/shipping.ts#withBottleneckRatios',
    'src/contexts/insights/domain/services/shipping.ts#worstOf',
    'src/contexts/insights/domain/services/shipping.ts#longestPartOf',
    'src/contexts/insights/domain/services/shipping.ts#botsFrom',
  ],
  histories: sequences(DAYS, 4).filter((days) => days.length === 4),
  label: (days) => days.map((each) => each ?? 'untimed').join(', '),
  resolve: (days) => days,
  model: (days) => {
    const fixes = judgedOf(
      FIXED.map((each) => (each === null ? null : (days[each] ?? null))),
    );
    const merged = days.map((each) => each ?? 0);
    const all = merged.reduce((sum, each) => sum + each, 0);

    const parts = merged.slice(0, 3);
    const longest = Math.max(...parts);

    return {
      longestPart:
        longest === 0 ? null : STATION_STAGES[parts.indexOf(longest)],
      bots: [3, 1, 0].flatMap((each) =>
        TYPES.flatMap((login, index) =>
          merged[index] === each
            ? [
                {
                  login,
                  comments: each,
                  reviews: index + 10,
                  resolved: index === 0 ? null : 1 / index,
                },
              ]
            : [],
        ),
      ),
      station: { lineId: 'line_1', stationId: 'station_1' },
      types: [3, 1, 0, null].flatMap((each) =>
        TYPES.filter((_, index) => days[index] === each),
      ),
      rounds: merged.map((each, index) => ({
        rounds: ROUND_BUCKETS[index],
        merged: each * 2,
        rate: all === 0 ? null : each / all,
      })),
      stages: judgedOf(days).map((each, index) => ({
        kind: ['coding', ...REVIEW][index],
        ...each,
        fixes: FIXED[index] === null ? [] : [{ type: 'fix', ...fixes[index] }],
      })),
    };
  },
  driver: noting((days, observe) => {
    const day = (index: number) => days[index] ?? null;
    const nobody = { spotlight: lasting(null), people: lasting(null) };
    const week = (name: string) => ({
      week: name,
      merged: 0,
      rounds: ROUND_BUCKETS.map((rounds, index) => ({
        rounds,
        merged: day(index) ?? 0,
      })),
    });
    const shipping = shippingFrom({
      toMerge: nobody,
      toMergeBefore: nobody,
      mergeDays: [],
      types: TYPES.map((type, index) => ({
        type,
        merged: 1,
        toMerge: { spotlight: lasting(day(index)), people: lasting(null) },
      })),
      // The same twice, so that the totals are double.
      depth: [week('2026-09-21'), week('2026-09-28')],
      reviewDays: [],
      bots: TYPES.map((login, index) => ({
        login,
        comments: day(index) ?? 0,
        reviews: index + 10,
        threads: index,
        resolvedThreads: Math.min(index, 1),
      })),
      pipeline: {
        merged: 0,
        types: [],
        coding: withFixes(stageOf('coding', day(0)), day(FIXED[0])),
        stations: [
          {
            kind: 'station',
            location: { lineId: 'line_1', stationId: 'station_1' },
            times: {
              all: {
                total: lasting(1),
                parts: {
                  queued: lasting(day(0)),
                  running: lasting(day(1)),
                  inbox: lasting(day(2)),
                },
              },
              types: [],
            },
          },
        ],
        review: REVIEW.map((kind, index) => {
          const stage = stageOf(kind, day(index + 1));

          return kind === 'inReview' ? withFixes(stage, day(FIXED[2])) : stage;
        }),
      },
    });

    observe('shipping', {
      longestPart:
        shipping.pipeline.layouts.stations[0]?.times.all.longestPart?.p50,
      bots: shipping.bots.map((each) => ({
        login: each.login,
        comments: each.comments,
        reviews: each.reviews,
        resolved: each.resolvedRate,
      })),
      station: shipping.pipeline.layouts.stations[0]?.location,
      types: shipping.slowestFirst.p50,
      rounds: shipping.depthTotals.map(({ rounds, merged, rate }) => ({
        rounds,
        merged,
        rate,
      })),
      stages: shipping.pipeline.layouts.stages.map(({ kind, times }) => ({
        kind,
        ratio: times.all.bottleneckRatio.p50,
        worst: times.all.worst.p50,
        fixes: times.types.map((each) => ({
          type: each.type,
          ratio: each.times.bottleneckRatio.p50,
          worst: each.times.worst.p50,
        })),
      })),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'shipping',
      'the slowest, and shares of all',
      seen(observations, 'shipping'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'the slowest, and shares of all',
      history: { enumerated: 1 },
      corrupt: saying('shipping', 'nothing'),
    },
  ],
});
