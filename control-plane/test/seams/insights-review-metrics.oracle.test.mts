// What the reviews of a pull request add up to, in any order they are read in.
//
//   a request for changes, a comment, an approval  // → two rounds, first reviewed by the first
import {
  type ObservedBotComment,
  type ObservedReview,
  type ObservedThread,
  reviewMetricsOf,
} from '@insights/domain/services/pull-request-review-metrics';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const AUTHOR = 'ada';

const REVIEWS = {
  'a bot comments': {
    hour: 1,
    state: 'commented',
    login: 'review-bot',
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

// What bots said on it besides their reviews: line comments that open a thread, one of them deleted, a reply on a line,
// and a remark in the conversation. GitHub lists the first thread too, resolved, and one whose first comment is gone.
const BOT_COMMENTS = [
  { id: 1, on: 'line', login: 'lint-bot', opensThread: true, deleted: false },
  { id: 2, on: 'line', login: 'lint-bot', opensThread: true, deleted: true },
  {
    id: 3,
    on: 'conversation',
    login: 'docs-bot',
    opensThread: false,
    deleted: false,
  },
  { id: 4, on: 'line', login: 'docs-bot', opensThread: false, deleted: false },
  { id: 5, on: 'line', login: 'lint-bot', opensThread: true, deleted: false },
] as const satisfies readonly ObservedBotComment[];
const THREADS = [
  {
    id: 'a',
    firstCommentId: 1,
    login: 'lint-bot',
    byBot: true,
    resolved: true,
  },
  {
    id: 'b',
    firstCommentId: null,
    login: 'gone-bot',
    byBot: true,
    resolved: false,
  },
  { id: 'c', firstCommentId: 9, login: 'grace', byBot: false, resolved: true },
] as const satisfies readonly ObservedThread[];

oracleProperty({
  id: 'insights-review-metrics',
  law: {
    statement:
      'Each approval or request for changes by a person is a round, and comments after the last are one round still open. Bots and dismissed reviews make no round and are no first review, but do unblock it, unlike its author. It was first approved at the earliest approval still valid. A thread of a bot counts once, whether its comment or GitHub names it, and a deleted comment not at all.',
    authority:
      "pull-request-review-metrics.spec.ts: 'counts each approval or request for changes by a person as a round', 'counts comments after the last verdict as a round still open', 'leaves out what bots said', 'leaves out a dismissed review, which still unblocks', 'is not unblocked by its author reviewing it', 'was first approved at the earliest approval that is still valid', and 'takes the earliest review by a person as the first, whatever order it came in'.",
    limits: 'One set of bot comments and threads.',
  },
  owns: [
    'src/contexts/insights/domain/services/pull-request-review-metrics.ts#reviewMetricsOf',
    'src/contexts/insights/domain/services/pull-request-review-metrics.ts#roundsOf',
    'src/contexts/insights/domain/services/pull-request-review-metrics.ts#earliestOf',
    'src/contexts/insights/domain/services/pull-request-review-metrics.ts#botActivityOf',
    'src/contexts/insights/domain/services/pull-request-review-metrics.ts#botLoginsOf',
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
      bots: [
        {
          login: 'docs-bot',
          reviews: 0,
          comments: 2,
          threads: 0,
          resolvedThreads: 0,
        },
        {
          login: 'gone-bot',
          reviews: 0,
          comments: 0,
          threads: 1,
          resolvedThreads: 0,
        },
        {
          login: 'lint-bot',
          reviews: 0,
          comments: 2,
          threads: 2,
          resolvedThreads: 1,
        },
        ...(has('a bot comments')
          ? [
              {
                login: 'review-bot',
                reviews: 1,
                comments: 0,
                threads: 0,
                resolvedThreads: 0,
              },
            ]
          : []),
      ],
      reviewedAt: people.filter(has).map((each) => REVIEWS[each].hour),
    };
  },
  driver: noting((names, observe) => {
    const metrics = reviewMetricsOf({
      author: AUTHOR,
      reviews: names.map(reviewOf),
      botComments: BOT_COMMENTS,
      threads: THREADS,
    });
    const hourOf = (at: Date | null) => at?.getUTCHours() ?? null;

    observe('metrics', {
      first: hourOf(metrics.firstReviewAt),
      unblocked: hourOf(metrics.firstUnblockingReviewAt),
      approved: hourOf(metrics.firstApprovedAt),
      reviews: metrics.reviews,
      rounds: metrics.reviewRounds,
      bots: metrics.botActivity,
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
