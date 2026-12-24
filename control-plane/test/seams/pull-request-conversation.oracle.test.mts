// What people and bots say on a pull request: reviews, comments and threads, whatever order GitHub's webhooks
// about them arrive in, and however often each is sent.
//
//   dismissed(1), review(1)             // → review 1 is dismissed: announced, then retracted
//   deleted(1), created(1)              // → no comment
//   resolved(A), unresolved(A)          // → A is not resolved
//
// Each law is one the code states already, in its comments and plain tests; none is a new decision.
import type { PullRequestComment } from '@github/domain/aggregates/pull-request.aggregate';
import { PullRequestReviewDismissed } from '@github/domain/events/pull-request-review-dismissed.event';
import { PullRequestReviewSubmitted } from '@github/domain/events/pull-request-review-submitted.event';
import {
  PullRequestUpdated,
  type UpdatedPullRequest,
} from '@github/domain/events/pull-request-updated.event';
import { ReviewCommentReceived } from '@github/domain/events/review-comment-received.event';
import { PullRequestReview } from '@github/domain/value-objects/pull-request-review.vo';
import { PullRequestThread } from '@github/domain/value-objects/pull-request-thread.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen, sequences } from './histories';
import {
  FROM,
  NOW,
  PullRequestsInMemory,
  snapshotOf,
  syncOver,
  URL_7,
} from './pull-requests-in-memory';

const TESTS =
  'src/contexts/github/domain/aggregates/pull-request.aggregate.spec.ts';

const known = async () => {
  const pullRequests = new PullRequestsInMemory();
  const sync = syncOver(pullRequests, NOW);

  await sync.updateDetails(FROM, snapshotOf());
  pullRequests.events.length = 0;

  return { pullRequests, sync };
};

const updatesIn = ({
  events,
}: PullRequestsInMemory): readonly UpdatedPullRequest[] =>
  events.flatMap((each) =>
    each instanceof PullRequestUpdated ? [each.updated] : [],
  );

const lastOf = <T,>(items: readonly T[]): T | undefined =>
  items[items.length - 1];

// ---- 1. Reviews ----

type ReviewTurn =
  | 'review 1'
  | 'review 1 again'
  | 'dismissal of 1'
  | 'dismissal of 1 again'
  | 'wordless review 2'
  | 'review 3, words not read';

const REVIEW_1 = {
  id: 1,
  state: 'changes-requested',
  login: 'grace',
  byBot: false,
  at: new Date('2026-12-01T09:00:00Z'),
} as const;

const SAID = { body: 'Add a test.', outside: true, commitId: 'abc1234' };

const reviewIdOf = (turn: ReviewTurn): number | null =>
  turn.startsWith('review 1')
    ? 1
    : turn === 'wordless review 2'
      ? 2
      : turn.startsWith('review 3')
        ? 3
        : null;

// What a review said reaches the change, so a dismissal has to take it back even when it arrives first.
oracleProperty({
  id: 'reviews',
  law: {
    statement:
      'Whatever order reviews and dismissals arrive in and however often, each review is kept once, in the order they arrived, and is known as dismissed once its dismissal arrived. A review with words is announced once, and its dismissal once, after it.',
    authority: `${TESTS}, 'reviews': 'keeps each review once', 'says what a person wrote in a review, once', 'says nothing of a review with an empty body', 'says which reviews were dismissed, whichever arrives first', 'announces a dismissal that came before its review right after the review'.`,
    limits: 'Not the dismissal of a review without words.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.recordReview',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.dismissReview',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.dismissed',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.reviewed',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.reviewDismissed',
  ],
  histories: [
    ...orders<ReviewTurn>([
      'review 1',
      'review 1 again',
      'dismissal of 1',
      'dismissal of 1 again',
      'wordless review 2',
    ]),
    ['review 3, words not read'],
    ['review 3, words not read', 'review 1', 'dismissal of 1'],
  ],
  label: (turns) => turns.join(', ') || 'nothing',
  model: (turns) => {
    const reviews = [...new Set(turns.map(reviewIdOf))].filter(
      (each) => each !== null,
    );
    const dismissed = turns.some((each) => each.startsWith('dismissal'));
    const { at, ...review } = REVIEW_1;

    return {
      reviews,
      dismissed: { 1: dismissed, 2: false },
      announced: [
        ...(reviews.includes(1)
          ? [
              {
                submitted: {
                  ...review,
                  ...SAID,
                  submittedAt: at.toISOString(),
                },
              },
            ]
          : []),
        ...(dismissed && reviews.includes(1) ? [{ dismissed: 1 }] : []),
      ],
      updated: {
        reviews,
        dismissed: dismissed && reviews.includes(1) ? [1] : [],
      },
    };
  },
  driver: noting(async (turns, observe) => {
    const { pullRequests, sync } = await known();

    for (const turn of turns) {
      const id = reviewIdOf(turn);

      await (id === null
        ? sync.reviewDismissed(FROM, URL_7, null, 1)
        : sync.reviewed(
            FROM,
            URL_7,
            null,
            PullRequestReview.of({ ...REVIEW_1, id }),
            id === 1 ? SAID : id === 2 ? { ...SAID, body: ' ' } : null,
          ));
    }

    const row = pullRequests.at(URL_7);
    const updated = lastOf(updatesIn(pullRequests));
    const ids = (updated?.reviews ?? []).map((each) => each.id);

    observe('reviews', {
      reviews: row?.reviews.map((each) => each.id),
      dismissed: { 1: row?.dismissed(1), 2: row?.dismissed(2) },
      announced: pullRequests.events.flatMap((each): object[] =>
        each instanceof PullRequestReviewSubmitted
          ? [
              {
                submitted: {
                  ...each.review,
                  submittedAt: each.review.submittedAt?.toISOString(),
                },
              },
            ]
          : each instanceof PullRequestReviewDismissed
            ? [{ dismissed: each.reviewId }]
            : [],
      ),
      updated: {
        reviews: ids,
        dismissed: (updated?.dismissedReviews ?? []).filter((each) =>
          ids.includes(each),
        ),
      },
    });
  }),
  check: (_turns, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('reviews', 'reviews', seen(observations, 'reviews'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'a review is lost',
      law: 'reviews',
      history: { enumerated: 1 },
      corrupt: saying('reviews', { reviews: [] }),
    },
  ],
});

// ---- 2. Comments ----

type CommentTurn = 'created' | 'created again' | 'edited' | 'deleted';

interface Commenting {
  readonly by: 'person' | 'bot';
  readonly on: 'line' | 'conversation';
  readonly reply: boolean;
  readonly turns: readonly CommentTurn[];
}

const DETAILS = {
  url: `${URL_7}#discussion_r1`,
  path: 'src/api.ts',
  body: 'Why?',
  outside: false,
  writtenAt: null,
  updatedAt: null,
  commitId: null,
  subject: 'file',
} as const;

const commentOf = (
  id: number,
  { by, on, reply }: Omit<Commenting, 'turns'>,
  action: PullRequestComment['action'],
): PullRequestComment => ({
  id,
  on,
  action,
  login: by === 'bot' ? 'coderabbitai[bot]' : 'grace',
  inReplyToId: reply ? 5 : null,
  byBot: by === 'bot',
  details: on === 'line' ? DETAILS : null,
});

// Before the history: another comment of the same kind, and a bot's with the same id in the other place.
const SEEDED = 2;

oracleProperty({
  id: 'comments',
  law: {
    statement:
      "Whatever order GitHub's word of a comment arrives in and however often its creation does, a person's comment on a line counts once until it is deleted, a bot's is kept once and marked once it is deleted, and one deleted first never counts. Its creation is announced once, unless it was deleted before, and each edit and deletion of a line comment is announced.",
    authority: `${TESTS}: 'counts each comment a person made once, and stops counting a deleted one', 'does not count a deleted comment again when its creation arrives after', 'keeps a bot comment once, and keeps it deleted however late its creation arrives', 'keeps each comment a bot made, and whether it opened a thread', 'says a review comment was received, once for its creation and again for each edit', 'says nothing for a conversation comment'.`,
    limits:
      'Not an edit or a deletion that GitHub sends twice, nor a bot without a name.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.recordComment',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.knowsComment',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.peopleCommented',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.botCommented',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.commented',
  ],
  histories: (
    [
      { by: 'person', on: 'line', reply: false },
      { by: 'bot', on: 'line', reply: false },
      { by: 'bot', on: 'line', reply: true },
      { by: 'person', on: 'conversation', reply: false },
      { by: 'bot', on: 'conversation', reply: false },
    ] as const
  ).flatMap((kind) =>
    orders<CommentTurn>(['created', 'created again', 'edited', 'deleted']).map(
      (turns): Commenting => ({ ...kind, turns }),
    ),
  ),
  label: ({ by, on, reply, turns }) =>
    `${by}, ${on}${reply ? ' reply' : ''}: ${turns.join(', ') || 'nothing'}`,
  model: ({ by, on, reply, turns }) => {
    const firstOf = (action: string): number =>
      turns.findIndex((each) => each.startsWith(action));
    const created = firstOf('created');
    const deleted = firstOf('deleted');
    const counted = created >= 0 && (deleted < 0 || created < deleted);
    const kept = by === 'bot' || on === 'line';
    const other = by === 'bot' ? [{ id: SEEDED, on, deleted: false }] : [];

    return {
      people:
        by === 'person' && on === 'line'
          ? [...(counted && deleted < 0 ? [1] : []), SEEDED]
          : [],
      bots: [
        ...(by === 'bot' && (counted || deleted >= 0)
          ? [{ id: 1, on, deleted: deleted >= 0 }]
          : []),
        ...other,
      ].map((each) => ({
        ...each,
        opensThread: on === 'line' && !reply,
        login: 'coderabbitai[bot]',
      })),
      // It says how many comments there are each time that changes.
      updates: kept && counted ? (deleted < 0 ? 1 : 2) : 0,
      announced:
        on === 'line'
          ? turns
              .filter(
                (each, index) =>
                  !each.startsWith('created') || (counted && index === created),
              )
              .map((each) => ({
                action: each.replace(' again', ''),
                id: 1,
                byBot: by === 'bot',
                inReplyToId: reply ? 5 : null,
                login: by === 'bot' ? 'coderabbitai[bot]' : 'grace',
                body: DETAILS.body,
              }))
          : [],
    };
  },
  driver: noting(async ({ turns, ...kind }, observe) => {
    const { pullRequests, sync } = await known();
    const elsewhere = {
      by: 'bot',
      on: kind.on === 'line' ? 'conversation' : 'line',
      reply: false,
    } as const;

    await sync.commented(FROM, URL_7, null, commentOf(1, elsewhere, 'created'));
    await sync.commented(FROM, URL_7, null, commentOf(SEEDED, kind, 'created'));
    pullRequests.events.length = 0;

    for (const turn of turns) {
      await sync.commented(
        FROM,
        URL_7,
        null,
        commentOf(1, kind, turn === 'created again' ? 'created' : turn),
      );
    }

    const row = pullRequests.at(URL_7);
    const updates = updatesIn(pullRequests);

    observe('comments', {
      people: [...(row?.comments ?? [])].sort((one, other) => one - other),
      bots: (row?.botComments ?? [])
        .filter((each) => each.on === kind.on)
        .map(({ id, on, deleted, opensThread, login }) => ({
          id,
          on,
          deleted,
          opensThread,
          login,
        }))
        .sort((one, other) => one.id - other.id),
      updates: updates.length,
      announced: pullRequests.events.flatMap((each) =>
        each instanceof ReviewCommentReceived
          ? [
              {
                action: each.action,
                id: each.comment.id,
                byBot: each.comment.byBot,
                inReplyToId: each.comment.inReplyToId,
                login: each.comment.login,
                body: each.comment.body,
              },
            ]
          : [],
      ),
    });
    observe('elsewhere', [
      row?.botComments.filter((each) => each.on !== kind.on).length,
      updates.every(
        (each, index) =>
          index < updates.length - 1 ||
          (each.reviewComments === row?.comments.length &&
            each.botComments.length === row.botComments.length),
      ),
    ]);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('comments', 'comments', seen(observations, 'comments'), expected) ??
    differs(
      'elsewhere',
      'nothing else changes',
      seen(observations, 'elsewhere'),
      [1, true],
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
      name: 'the comment is lost',
      law: 'comments',
      history: { enumerated: 1 },
      corrupt: saying('comments', { people: [] }),
    },
    {
      name: 'the comment in the other place is lost',
      law: 'nothing else changes',
      history: { enumerated: 1 },
      corrupt: saying('elsewhere', [0, true]),
    },
  ],
});

// ---- 3. Threads ----

const THREADS = {
  'A resolved': { id: 'A', byBot: true, resolved: true },
  'A opened again': { id: 'A', byBot: true, resolved: false },
  'B resolved': { id: 'B', byBot: true, resolved: true },
  'a person’s resolved': { id: 'C', byBot: false, resolved: true },
} as const;

type ThreadTurn = keyof typeof THREADS;

// GitHub gives a thread no time, so what arrives last is what holds.
oracleProperty({
  id: 'threads',
  law: {
    statement:
      "Each thread a bot opened is kept as last heard of, a person's is left out, and an update is announced only when a thread changes.",
    authority: `${TESTS}: 'keeps the threads a bot opened and whether each is resolved now', 'takes a thread resolved again as nothing new, and leaves a person’s thread out'.`,
    limits:
      'Webhooks of one thread that arrive out of order: GitHub does not say when each happened.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.resolveThread',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.threadResolved',
  ],
  histories: sequences<ThreadTurn>(
    ['A resolved', 'A opened again', 'B resolved', 'a person’s resolved'],
    3,
  ),
  label: (turns) => turns.join(', ') || 'nothing',
  model: (turns) => {
    const ofBots = turns.map((each) => THREADS[each]).filter((e) => e.byBot);
    const lastSaid = (id: string, before = ofBots.length) =>
      ofBots
        .slice(0, before)
        .reverse()
        .find((each) => each.id === id)?.resolved;

    return {
      threads: ['A', 'B'].flatMap((id) => {
        const resolved = lastSaid(id);

        return resolved === undefined ? [] : [{ id, resolved }];
      }),
      updates: ofBots.filter(
        (each, index) => lastSaid(each.id, index) !== each.resolved,
      ).length,
    };
  },
  driver: noting(async (turns, observe) => {
    const { pullRequests, sync } = await known();

    for (const turn of turns) {
      await sync.threadResolved(
        FROM,
        URL_7,
        null,
        PullRequestThread.of({
          ...THREADS[turn],
          firstCommentId: null,
          login: null,
        }),
      );
    }

    observe('threads', {
      threads: (pullRequests.at(URL_7)?.threads ?? [])
        .map(({ id, resolved }) => ({ id, resolved }))
        .sort((one, other) => (one.id < other.id ? -1 : 1)),
      updates: updatesIn(pullRequests).length,
    });
  }),
  check: (_turns, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('threads', 'threads', seen(observations, 'threads'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'a thread nobody opened',
      law: 'threads',
      history: { enumerated: 0 },
      corrupt: saying('threads', { threads: ['A'], updates: 1 }),
    },
  ],
});

// ---- 4. What comes with them ----

const WORDS = ['review', 'dismissal', 'comment', 'thread', 'rerun'] as const;

interface Word {
  readonly word: (typeof WORDS)[number];
  readonly about: 'known' | 'unknown' | 'address not https';
}

oracleProperty({
  id: 'what-comes-with-a-word',
  law: {
    statement:
      'A review, dismissal, comment or thread brings what GitHub says of its pull request with it, so the pull request is taken in or brought up to date, which is announced once with it. What GitHub says of another pull request changes nothing. A rerun brings nothing. One whose address is not https changes nothing. None of them fails.',
    authority:
      "Plain tests of PullRequestSync: 'records a pull request first received through a review on it', 'applies what a review says of its pull request along with the review', 'keeps a rerun of checks that failed on GitHub on a pull request it has, and on no other'; and PullRequest's 'records each change once, at the version it will be stored as'.",
    limits: 'One word at a time.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#notUpdated',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.withEvent',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.updateFrom',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.updateDetails',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.reviewed',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.reviewDismissed',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.commented',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.threadResolved',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.rerunAfterInfrastructureFailure',
  ],
  histories: WORDS.flatMap((word) =>
    (['known', 'unknown', 'address not https'] as const).map((about): Word => ({
      word,
      about,
    })),
  ),
  label: ({ word, about }) => `${word}, ${about}`,
  model: ({ word, about }) => {
    const heard = about !== 'address not https';
    const title =
      heard && word !== 'rerun'
        ? 'Renamed'
        : about === 'unknown'
          ? null
          : 'Retry uploads';

    return {
      title,
      kept: heard && title !== null ? 1 : 0,
      // However much of it is new, it is said once.
      updates: heard && word !== 'rerun' ? 1 : 0,
      another: true,
    };
  },
  driver: noting(async ({ word, about }, observe) => {
    const pullRequests = new PullRequestsInMemory();
    const sync = syncOver(pullRequests, NOW);
    const url = about === 'address not https' ? 'http://x.test/1' : URL_7;
    const snapshot = snapshotOf({ title: 'Renamed', updatedAt: NOW });
    const says: Record<Word['word'], () => Promise<void>> = {
      review: () =>
        sync.reviewed(FROM, url, snapshot, PullRequestReview.of(REVIEW_1)),
      dismissal: () => sync.reviewDismissed(FROM, url, snapshot, 1),
      comment: () =>
        sync.commented(
          FROM,
          url,
          snapshot,
          commentOf(1, { by: 'person', on: 'line', reply: false }, 'created'),
        ),
      thread: () =>
        sync.threadResolved(
          FROM,
          url,
          snapshot,
          PullRequestThread.of({
            ...THREADS['A resolved'],
            firstCommentId: null,
            login: null,
          }),
        ),
      rerun: () =>
        sync.rerunAfterInfrastructureFailure(FROM, url, 'abc1234', {
          suite: 1,
          runs: [1],
          checks: [],
          failedAt: NOW,
          dueAt: NOW,
        }),
    };

    if (about !== 'unknown') {
      await sync.updateDetails(FROM, snapshotOf());
    }

    pullRequests.events.length = 0;
    await says[word]();

    const row = pullRequests.at(URL_7);

    observe('after', {
      title: row?.title ?? null,
      kept: row
        ? row.reviews.length +
          row.dismissedReviews.length +
          row.comments.length +
          row.threads.length +
          (row.headChecks?.reruns.length ?? 0)
        : 0,
      updates: updatesIn(pullRequests).length,
      another:
        row?.updateFrom(snapshotOf({ number: 8 })) === (row ?? undefined),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('after', 'comes with it', seen(observations, 'after'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'the pull request keeps its old title',
      law: 'comes with it',
      history: { enumerated: 0 },
      corrupt: saying('after', {
        title: 'Retry uploads',
        kept: 1,
      }),
    },
  ],
});
