// What the reviews of a pull request add up to, in any order they are read in.
//
//   a request for changes, a comment, an approval  // → two rounds, first reviewed by the first
import {
  type ObservedReview,
  reviewMetricsOf,
} from '@insights/domain/services/pull-request-review-metrics';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const AUTHOR = 'ada';

const REVIEWS = {
  'a bot comments': {
    hour: 1,
    state: 'commented',
    login: 'lint-bot',
    byBot: true,
    dismissed: false,
  },
  'the author comments': {
    hour: 2,
    state: 'commented',
    login: AUTHOR,
    byBot: false,
    dismissed: false,
  },
  'approved, then dismissed': {
    hour: 3,
    state: 'approved',
    login: 'grace',
    byBot: false,
    dismissed: true,
  },
  'changes requested': {
    hour: 4,
    state: 'changes-requested',
    login: 'grace',
    byBot: false,
    dismissed: false,
  },
  approved: {
    hour: 5,
    state: 'approved',
    login: 'alan',
    byBot: false,
    dismissed: false,
  },
  'commented after': {
    hour: 6,
    state: 'commented',
    login: 'alan',
    byBot: false,
    dismissed: false,
  },
} as const;

type Name = keyof typeof REVIEWS;

const NAMES = [
  'a bot comments',
  'the author comments',
  'approved, then dismissed',
  'changes requested',
  'approved',
  'commented after',
] as const satisfies readonly Name[];

const reviewOf = (name: Name, id: number): ObservedReview => {
  const { hour, ...review } = REVIEWS[name];

  return { id, ...review, at: new Date(Date.UTC(2026, 8, 30, hour)) };
};

oracleProperty({
  id: 'insights-review-metrics',
  law: {
    statement:
      'Each approval or request for changes by a person is a round, and comments after the last are one round still open. Bots and dismissed reviews make no round and are no first review, but do unblock it, unlike its author. It was first approved at the earliest approval still valid.',
    authority:
      "pull-request-review-metrics.spec.ts: 'counts each approval or request for changes by a person as a round', 'counts comments after the last verdict as a round still open', 'leaves out what bots said', 'leaves out a dismissed review, which still unblocks', 'is not unblocked by its author reviewing it', 'was first approved at the earliest approval that is still valid', and 'takes the earliest review by a person as the first, whatever order it came in'.",
    limits: 'Not bot comments and threads.',
  },
  owns: [
    'src/contexts/insights/domain/services/pull-request-review-metrics.ts#reviewMetricsOf',
    'src/contexts/insights/domain/services/pull-request-review-metrics.ts#roundsOf',
    'src/contexts/insights/domain/services/pull-request-review-metrics.ts#earliestOf',
  ],
  histories: orders(NAMES),
  label: (names) => names.join('; ') || 'no reviews',
  resolve: (names) => names,
  model: (names) => {
    const has = (name: Name) => names.includes(name);
    const first = (among: readonly Name[]) =>
      Math.min(...among.filter(has).map((each) => REVIEWS[each].hour));
    const known = (hour: number) => (Number.isFinite(hour) ? hour : null);
    const people = [
      'the author comments',
      'changes requested',
      'approved',
      'commented after',
    ] as const;
    const verdicts = Number(has('changes requested')) + Number(has('approved'));
    const open =
      has('commented after') || (verdicts === 0 && has('the author comments'));

    return {
      first: known(first(people)),
      unblocked: known(
        first(NAMES.filter((each) => each !== 'the author comments')),
      ),
      approved: known(first(['approved'])),
      reviews: people.filter(has).length,
      rounds: verdicts + Number(open),
      reviewedAt: people.filter(has).map((each) => REVIEWS[each].hour),
    };
  },
  driver: noting((names, observe) => {
    const metrics = reviewMetricsOf({
      author: AUTHOR,
      reviews: names.map(reviewOf),
      botComments: [],
      threads: [],
    });
    const hourOf = (at: Date | null) => at?.getUTCHours() ?? null;

    observe('metrics', {
      first: hourOf(metrics.firstReviewAt),
      unblocked: hourOf(metrics.firstUnblockingReviewAt),
      approved: hourOf(metrics.firstApprovedAt),
      reviews: metrics.reviews,
      rounds: metrics.reviewRounds,
      reviewedAt: metrics.humanReviewedAt.map((each) => each.getUTCHours()),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'metrics',
      'a verdict of a person is a round',
      seen(observations, 'metrics'),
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
      law: 'a verdict of a person is a round',
      history: { enumerated: 1 },
      corrupt: saying('metrics', 'nothing'),
    },
  ],
});
