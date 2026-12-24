// What Spotlight announces of a pull request each time it changes: everything it knows, for those that count.
//
//   opened, reviewed, commented on, merged, reverted   // → the last update says all of it
//
// The law is one the code states already, in its plain tests; it is not a new decision.
import { PullRequestRevertMerged } from '@github/domain/events/pull-request-revert-merged.event';
import { PullRequestUpdated } from '@github/domain/events/pull-request-updated.event';
import { PullRequestReview } from '@github/domain/value-objects/pull-request-review.vo';
import { PullRequestThread } from '@github/domain/value-objects/pull-request-thread.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  FROM,
  NOW,
  OPENED_AT,
  PullRequestsInMemory,
  REPOSITORY,
  snapshotOf,
  syncOver,
  URL_7,
  WORKSPACE,
} from './pull-requests-in-memory';

const STEPS = [
  'is opened',
  'is a draft',
  'is talked about',
  'merges',
  'is reverted',
] as const;

interface History {
  // How many of the steps happened.
  readonly steps: number;
  readonly bot: boolean;
  readonly sized: boolean;
  readonly revert: boolean;
}

const minute = (n: number): Date => new Date(OPENED_AT.getTime() + n * 60_000);
const timeOf = (n: number): string => minute(n).toISOString();
const REVERTED_BY = 'https://github.com/acme/api/pull/9';

oracleProperty({
  id: 'announced-details',
  law: {
    statement:
      'Each time a pull request changes, one update announces all that is known of it: what GitHub says of it, when it was ready and closed, its reviews, comments and threads, and what reverted it, at the version it is stored as.',
    authority:
      "src/contexts/github/domain/aggregates/pull-request.aggregate.spec.ts: 'records what it received about a pull request, whether or not a task owns it' and 'records each change once, at the version it will be stored as'.",
    limits:
      'One of each thing said; the other pull request oracles cover what is kept of several.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.updatedPullRequest',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.closing',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.recordUpdated',
  ],
  histories: STEPS.flatMap((_, index) =>
    [true, false].flatMap((yes) => [
      { steps: index + 1, bot: yes, sized: yes, revert: yes },
      { steps: index + 1, bot: yes, sized: !yes, revert: !yes },
    ]),
  ),
  label: ({ steps, bot, sized, revert }: History) =>
    `${STEPS.slice(0, steps).join(', ')}; ${bot ? 'by a bot' : 'by a person'}, ${sized ? 'sized' : 'no size'}, ${revert ? 'a revert' : 'no revert'}`,
  model: ({ steps, bot, sized, revert }) => {
    const draft = steps >= 2;
    const talked = steps >= 3;
    const merged = steps >= 4;
    const reverted = steps >= 5;

    return {
      pullRequest: URL_7,
      repository: 'acme/api',
      number: 7,
      title: revert ? 'Revert "Uploads"' : 'Retry uploads',
      author: 'ada',
      authorIsBot: bot,
      branch: 'fix',
      additions: sized ? 1 : null,
      deletions: sized ? 2 : null,
      changedFiles: sized ? 3 : null,
      openedAt: timeOf(0),
      state: merged ? 'merged' : 'open',
      closedAt: merged ? timeOf(4) : null,
      updatedAt: timeOf(merged ? 4 : draft ? 2 : 0),
      readyForReviewAt: timeOf(0),
      draftPeriods: draft ? [{ from: timeOf(2), to: null }] : [],
      reviews: talked ? [1] : [],
      dismissedReviews: talked ? [1] : [],
      reviewComments: talked ? 1 : 0,
      botComments: talked ? [3] : [],
      threads: talked ? ['A'] : [],
      isRevert: revert,
      revertedBy: reverted ? REVERTED_BY : null,
      revertedBecause: reverted ? 'It broke the build.' : null,
      // The version it is stored as.
      kept: true,
    };
  },
  driver: noting(async ({ steps, bot, sized, revert }, observe) => {
    const pullRequests = new PullRequestsInMemory();
    const sync = syncOver(pullRequests, NOW);
    const opened = snapshotOf({
      title: revert ? 'Revert "Uploads"' : 'Retry uploads',
      authorIsBot: bot,
      size: sized ? { additions: 1, deletions: 2, changedFiles: 3 } : null,
    });
    const say = (id: number, byBot: boolean): Promise<void> =>
      sync.commented(FROM, URL_7, null, {
        id,
        on: 'line',
        action: 'created',
        login: 'grace',
        inReplyToId: null,
        byBot,
        details: null,
      });
    const take = [
      () => sync.updateDetails(FROM, opened),
      () =>
        sync.updateDetails(FROM, {
          ...opened,
          draft: true,
          markedDraftAt: minute(2),
          updatedAt: minute(2),
        }),
      async () => {
        await sync.reviewed(
          FROM,
          URL_7,
          null,
          PullRequestReview.of({
            id: 1,
            state: 'approved',
            login: 'grace',
            byBot: false,
            at: null,
          }),
        );
        await sync.reviewDismissed(FROM, URL_7, null, 1);
        await say(2, false);
        await say(3, true);
        await sync.threadResolved(
          FROM,
          URL_7,
          null,
          PullRequestThread.of({
            id: 'A',
            firstCommentId: 3,
            login: null,
            byBot: true,
            resolved: true,
          }),
        );
      },
      () =>
        sync.closed(FROM, URL_7, null, {
          repository: REPOSITORY,
          gitHubId: null,
          merge: { commit: 'c'.repeat(40) },
          closedAt: minute(4),
        }),
      () =>
        sync.revertMerged(
          new PullRequestRevertMerged(
            WORKSPACE,
            PullRequestUrl.of(REVERTED_BY),
            REPOSITORY,
            { kind: 'number', number: 7 },
            'It broke the build.',
            null,
          ),
        ),
    ];

    for (const each of take.slice(0, steps)) {
      await each();
    }

    const updated = pullRequests.events
      .flatMap((each) =>
        each instanceof PullRequestUpdated ? [each.updated] : [],
      )
      .pop();

    if (!updated) {
      throw new Error('Nothing was announced');
    }

    const { version, ...said } = updated;

    observe('announced', {
      ...said,
      pullRequest: said.pullRequest.value,
      repository: said.repository.value,
      openedAt: said.openedAt.toISOString(),
      closedAt: said.closedAt?.toISOString() ?? null,
      updatedAt: said.updatedAt.toISOString(),
      readyForReviewAt: said.readyForReviewAt?.toISOString() ?? null,
      draftPeriods: said.draftPeriods.map(({ from, to }) => ({
        from: from.toISOString(),
        to: to?.toISOString() ?? null,
      })),
      reviews: said.reviews.map(({ id }) => id),
      botComments: said.botComments.map(({ id }) => id),
      threads: said.threads.map(({ id }) => id),
      revertedBy: said.revertedBy?.value ?? null,
      kept: version === pullRequests.at(URL_7)?.version,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'announced',
      'all that is known',
      seen(observations, 'announced'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'it says too little',
      law: 'all that is known',
      history: { enumerated: 0 },
      corrupt: saying('announced', { pullRequest: URL_7 }),
    },
  ],
});
