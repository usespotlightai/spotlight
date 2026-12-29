// A review that Ada submits, on its way to GitHub, with everything that can go wrong there, while she still changes a
// comment of it.
//
//   submitted, GitHub is down, posted       // → posted once
//   submitted, the server stops as it posts // → failed: nobody knows, so it is not sent again, and her comments are drafts
import { ReviewPostingFailedError } from '@change-review/application/errors/review-posting-failed.error';
import { ReviewReactions } from '@change-review/application/events/handlers/review-reactions.handler';
import type { PeoplePort } from '@change-review/application/ports/people.port';
import type {
  LeasedReviewDelivery,
  ReviewDeliveriesPort,
  ReviewDelivery,
} from '@change-review/application/ports/review-deliveries.port';
import type {
  PostedReview,
  ReviewPostingPort,
} from '@change-review/application/ports/review-posting.port';
import type { WorkPort } from '@change-review/application/ports/work.port';
import { DeliverReviews } from '@change-review/application/services/deliver-reviews.service';
import { SubmitReview } from '@change-review/application/services/submit-review.service';
import { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import type { ReviewVerdict } from '@change-review/domain/aggregates/review.aggregate';
import { Review } from '@change-review/domain/aggregates/review.aggregate';
import { IncludedCommentPosted } from '@change-review/domain/events/included-comment-posted.event';
import { IncludedCommentReturned } from '@change-review/domain/events/included-comment-returned.event';
import { ReviewCommentDeleted } from '@change-review/domain/events/review-comment-deleted.event';
import { ReviewCommentEdited } from '@change-review/domain/events/review-comment-edited.event';
import { ReviewSubmitted } from '@change-review/domain/events/review-submitted.event';
import { ReviewVersionConflictError } from '@change-review/domain/exceptions/review-version-conflict.error';
import type { ReviewCommentRepository } from '@change-review/domain/repositories/review-comment.repository';
import type { ReviewRepository } from '@change-review/domain/repositories/review.repository';
import { AuthorName } from '@change-review/domain/value-objects/author-name.vo';
import { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import { DeliveryFailure } from '@change-review/domain/value-objects/delivery-failure.vo';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// How it goes when a server next looks for what is due, 11 minutes later.
const TRIES = [
  'posted',
  'GitHub is down',
  'GitHub refuses it',
  'no answer, though it is there',
  'no answer, and it is not there',
  'posted, but that cannot be saved',
  'the server stops before it posts',
  'the server stops as it posts',
  'the answer is slow',
] as const;

type Try = (typeof TRIES)[number];

const STEPS = [
  ...TRIES,
  'the slow answer comes',
  'Ada edits a comment',
  'Ada deletes the comment',
  'Ada submits again',
  'the pull request is opened',
] as const;

type Step = (typeof STEPS)[number];

const isTry = (step: Step): step is Try => TRIES.some((each) => each === step);

const REVIEWS = ['an approval with two comments', 'one comment alone'] as const;

interface History {
  readonly review: (typeof REVIEWS)[number];
  readonly pullRequest: boolean;
  // Whether what follows from a step is heard only after the next.
  readonly heardLate: boolean;
  readonly steps: readonly Step[];
}

const MOST_STEPS = 4;

type State = 'on its way' | 'sending' | 'posted' | 'failed' | 'discarded';

interface Told {
  readonly alone: boolean;
  readonly opened: boolean;
  readonly deleted: boolean;
  readonly edited: boolean;
  readonly slow: number | null;
  readonly reviews: readonly State[];
}

const ended = (state: State | undefined) =>
  state === 'posted' || state === 'failed' || state === 'discarded';

const lastOf = (told: Told): State | undefined =>
  told.reviews[told.reviews.length - 1];

const moved = (told: Told, at: number, state: State): Told => ({
  ...told,
  reviews: told.reviews.map((each, index) => (index === at ? state : each)),
});

const AFTER_TRY: Readonly<Record<Try, State>> = {
  posted: 'posted',
  'GitHub is down': 'on its way',
  'GitHub refuses it': 'failed',
  'no answer, though it is there': 'failed',
  'no answer, and it is not there': 'failed',
  'posted, but that cannot be saved': 'failed',
  'the server stops before it posts': 'sending',
  'the server stops as it posts': 'sending',
  'the answer is slow': 'sending',
};

// What the rule says after a step, or null where it cannot happen.
const after = (told: Told, step: Step): Told | null => {
  const at = told.reviews.length - 1;
  const last = lastOf(told);

  if (isTry(step)) {
    if (!told.opened || ended(last)) {
      return step === 'posted' ? told : null;
    }
    if (last === 'sending') {
      // Whatever would happen now, nobody knows what happened before.
      return step === 'posted' ? moved(told, at, 'failed') : null;
    }
    if (told.alone && told.deleted && at === 0) {
      return step === 'posted' ? moved(told, at, 'discarded') : null;
    }

    return {
      ...moved(told, at, AFTER_TRY[step]),
      slow: step === 'the answer is slow' ? at : told.slow,
    };
  }

  switch (step) {
    case 'the slow answer comes':
      return told.slow === null
        ? null
        : {
            ...(told.reviews[told.slow] === 'sending'
              ? moved(told, told.slow, 'posted')
              : told),
            slow: null,
          };
    case 'Ada edits a comment':
      return told.edited || told.deleted ? null : { ...told, edited: true };
    case 'Ada deletes the comment':
      return told.deleted ? null : { ...told, deleted: true };
    case 'Ada submits again':
      return last !== 'failed' || told.reviews.length > 1
        ? null
        : { ...told, reviews: [...told.reviews, 'on its way'] };
    case 'the pull request is opened':
      return told.opened ? null : { ...told, opened: true };
  }
};

const begun = (history: Pick<History, 'review' | 'pullRequest'>): Told => ({
  alone: history.review === 'one comment alone',
  opened: history.pullRequest,
  deleted: false,
  edited: false,
  slow: null,
  reviews: ['on its way'],
});

const walks = (from: Told, most: number): (readonly Step[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...STEPS.flatMap((step) => {
          const to = after(from, step);

          return to === null
            ? []
            : walks(to, most - 1).map((rest) => [step, ...rest]);
        }),
      ];

const histories: readonly History[] = REVIEWS.flatMap((review) =>
  [true, false].flatMap((pullRequest) =>
    walks(begun({ review, pullRequest }), MOST_STEPS).flatMap((steps) =>
      [false, true]
        .filter((late) => !late || !steps.includes('Ada submits again'))
        .map((heardLate) => ({
          review,
          pullRequest,
          heardLate,
          steps,
        })),
    ),
  ),
);

const WORKSPACE = WorkspaceId.of('workspace_1');
const TASK = TaskId.of('task_1');
const ADA = UserId.of('user_ada');
const AUTHOR = ReviewAuthor.person(ADA, AuthorName.of('Ada'));
const PULL = 'https://github.com/acme/web/pull/7';
const HEAD = CommitSha.parsed('a'.repeat(40));
const FIRST = ReviewCommentId.of('comment_1');
const SECOND = ReviewCommentId.of('comment_2');
// What the second review says, which tells the two apart on GitHub.
const AGAIN = 'Again';
const ELEVEN_MINUTES = 11 * 60_000;

interface Row {
  readonly delivery: ReviewDelivery;
  dueAt: Date;
  state: 'pending' | 'done' | 'failed';
  attempts: number;
  sendingSince: Date | null;
}

const storedAgain = (review: Review): Review =>
  Review.rehydrate({
    id: review.id,
    workspaceId: review.workspaceId,
    taskId: review.taskId,
    repository: review.repository,
    author: review.author,
    verdict: review.verdict,
    body: review.body,
    reviewedCommit: review.reviewedCommit,
    comments: review.comments,
    stage: review.stage,
    submittedAt: review.submittedAt,
    version: review.version + 1,
  });

oracleProperty({
  id: 'change-review-delivered-reviews',
  law: {
    statement:
      'A review reaches GitHub at most once. Once its pull request is there, it ends: posted, or failed where GitHub refuses it or nobody can tell whether it got there, or discarded where all it said was deleted before it was sent. A comment of a review that is posted is on GitHub as Ada left it, or gone where she deleted it. One of a review that failed is a draft again, that she can submit again, and none stays on its way.',
    authority:
      "deliver-reviews.service.spec.ts: 'posts a submitted review with its comments, and stores where GitHub put them', 'waits, without counting it a failure, until the task has a pull request', 'retries later where GitHub answers with an error, then gives up', 'never posts a review twice where recording the first post failed', 'never posts again where GitHub sent no answer to a post' and 'discards a review whose every comment was deleted on its way, without calling GitHub'. review-comment.aggregate.spec.ts: 'goes back to draft where the review that contains it was never posted to GitHub', 'carries an edit made on its way to GitHub once it is posted' and 'stores where GitHub put a comment deleted on its way, and removes it there'.",
    limits:
      'One person, one task with one pull request that nobody pushes to, comments on lines only, at most two reviews, one after the other, and four steps. A server looks every 11 minutes, so a lease of 10 has always ended, and fewer tries fail than it takes to give up. What GitHub kept of a review that failed because nobody knows is not looked at: Ada is told to look there. Edits and deletions themselves always arrive.',
  },
  owns: [
    'src/contexts/change-review/application/services/deliver-reviews.service.ts#DeliverReviews.deliverDue',
    'src/contexts/change-review/application/services/submit-review.service.ts#SubmitReview.submit',
    'src/contexts/change-review/application/events/handlers/review-reactions.handler.ts#ReviewReactions.onCommentPosted',
    'src/contexts/change-review/application/events/handlers/review-reactions.handler.ts#ReviewReactions.onCommentReturned',
    'src/contexts/change-review/domain/aggregates/review.aggregate.ts#Review.postingPlan',
    'src/contexts/change-review/domain/aggregates/review.aggregate.ts#Review.postedAs',
    'src/contexts/change-review/domain/aggregates/review.aggregate.ts#Review.failedToPost',
    'src/contexts/change-review/domain/aggregates/review.aggregate.ts#Review.discard',
  ],
  histories,
  label: ({ review, pullRequest, heardLate, steps }) =>
    [
      review,
      ...(pullRequest ? [] : ['no pull request yet']),
      ...(heardLate ? ['what follows is heard late'] : []),
      ...steps,
    ].join('; '),
  resolve: (history) => history,
  model: (history) => {
    let told = begun(history);

    for (const step of history.steps) {
      told = after(told, step) ?? told;
    }
    if (!told.opened) {
      told = { ...told, opened: true };
    }
    // At the end GitHub answers, and a slow answer never comes.
    told = after(told, 'posted') ?? told;

    return {
      reviews: told.reviews,
      deleted: told.deleted,
      edited: told.edited,
    };
  },
  driver: noting(async ({ review, pullRequest, heardLate, steps }, observe) => {
    let time = Date.UTC(2026, 8, 30, 12);
    const now = () => new Date(time);
    const clock = { now, sleep: async () => undefined };
    let opened = pullRequest;
    let generated = 0;
    const ids = { generate: () => `id_${(generated += 1)}` };
    const comments = new Map<string, ReviewComment>();
    const reviews = new Map<string, Review>();
    const order: string[] = [];
    const rows: Row[] = [];
    let heard: DomainEvent[] = [];
    let answer: Try = 'posted';
    let savesFail = false;
    let stopped: () => void = () => undefined;
    let comesNow: (() => Promise<void>) | null = null;
    let onGitHub = new Map<number, string>();
    const posts = new Map<string, number>();

    const commentRepository = partial<ReviewCommentRepository>({
      find: async (id) => comments.get(id.value) ?? null,
      draftsOn: async () =>
        [...comments.values()].filter((each) => each.state === 'draft'),
      ofTask: async () => [...comments.values()],
      save: async (comment) => {
        heard.push(...comment.pullEvents());
        comments.set(comment.id.value, comment);
      },
    });
    const reviewRepository = partial<ReviewRepository>({
      add: async (added) => {
        heard.push(...added.pullEvents());
        order.push(added.id.value);
        reviews.set(added.id.value, storedAgain(added));
      },
      find: async (id) => reviews.get(id.value) ?? null,
      save: async (saved) => {
        if (savesFail && saved.state === 'posted') {
          throw new Error('The database could not be reached.');
        }
        if (reviews.get(saved.id.value)?.version !== saved.version) {
          throw new ReviewVersionConflictError(saved.id.value);
        }
        heard.push(...saved.pullEvents());
        reviews.set(saved.id.value, storedAgain(saved));
      },
    });
    const leased = (delivery: LeasedReviewDelivery) =>
      rows.find(
        (each) =>
          each.delivery.id.equals(delivery.id) &&
          each.state === 'pending' &&
          each.dueAt.getTime() === delivery.leaseUntil.getTime(),
      );
    const deliveries = partial<ReviewDeliveriesPort>({
      enqueue: async (delivery, dueAt) =>
        void rows.push({
          delivery,
          dueAt,
          state: 'pending',
          attempts: 0,
          sendingSince: null,
        }),
      leaseDue: async (at, leaseUntil) => {
        const due = rows.find(
          (each) => each.state === 'pending' && each.dueAt <= at,
        );

        if (!due) {
          return null;
        }
        due.dueAt = leaseUntil;

        return {
          ...due.delivery,
          attempts: due.attempts,
          leaseUntil,
          sendingSince: due.sendingSince,
        };
      },
      sending: async (delivery, at) => {
        const row = leased(delivery);

        if (!row || row.sendingSince) {
          return false;
        }
        row.sendingSince = at;

        return true;
      },
      delivered: async (delivery) => {
        const row = leased(delivery);

        if (row) {
          row.state = 'done';
        }
      },
      retry: async (delivery, retry) => {
        const row = leased(delivery);

        if (row) {
          row.dueAt = retry.at;
          row.sendingSince = null;
          row.attempts += retry.counted ? 1 : 0;
        }
      },
      failed: async (delivery) => {
        const row = leased(delivery);

        if (row) {
          row.state = 'failed';
        }
      },
    });

    const kept = (
      input: Parameters<ReviewPostingPort['submit']>[0],
    ): PostedReview => {
      const which = input.body === AGAIN ? order[1] : order[0];

      posts.set(which, (posts.get(which) ?? 0) + 1);

      return {
        githubId: 900 + posts.size,
        verdict: input.verdict,
        comments: input.comments.map(({ body }) => {
          const id = 100 + onGitHub.size;

          onGitHub.set(id, body);

          return { id, url: `${PULL}#discussion_r${id}` };
        }),
      };
    };
    const never = () => new Promise<PostedReview>(() => undefined);
    const github = partial<ReviewPostingPort>({
      headOf: async () => {
        if (answer === 'GitHub is down') {
          throw new ReviewPostingFailedError(
            DeliveryFailure.of('github-unreachable'),
          );
        }

        if (!HEAD) {
          throw new Error('The head is no commit.');
        }

        return HEAD;
      },
      submit: async (input) => {
        switch (answer) {
          case 'posted':
          case 'posted, but that cannot be saved':
            return kept(input);
          case 'GitHub is down':
            throw new ReviewPostingFailedError(
              DeliveryFailure.of('github-unreachable'),
            );
          case 'GitHub refuses it':
            throw new ReviewPostingFailedError(
              DeliveryFailure.of('github-rejected'),
            );
          case 'no answer, though it is there':
          case 'no answer, and it is not there':
            if (answer === 'no answer, though it is there') {
              kept(input);
            }
            throw new ReviewPostingFailedError(
              DeliveryFailure.of('github-unreachable'),
              { outcomeUnknown: true },
            );
          case 'the server stops before it posts':
          case 'the server stops as it posts':
            if (answer === 'the server stops as it posts') {
              kept(input);
            }
            stopped();

            return never();
          case 'the answer is slow': {
            const posted = kept(input);

            return new Promise<PostedReview>((resolve) => {
              const going = working;

              comesNow = async () => {
                resolve(posted);
                await going;
              };
              stopped();
            });
          }
        }
      },
      edit: async ({ commentId, body }) => void onGitHub.set(commentId, body),
      remove: async ({ commentId }) => void onGitHub.set(commentId, ''),
    });
    const pull = PullRequestUrl.of(PULL);
    const task = () => ({
      id: TASK,
      workspaceId: WORKSPACE,
      teamId: null,
      pullRequests: opened ? [pull] : [],
      openPullRequests: opened ? [pull] : [],
      reviewedPullRequest: null,
      reviewing: false,
      currentRunId: null,
      working: false,
    });
    const log = () => undefined;
    const delivering = new DeliverReviews(
      deliveries,
      reviewRepository,
      commentRepository,
      partial<WorkPort>({ task: async () => task() }),
      { isConnected: async () => true },
      partial<PeoplePort>({ find: async () => null }),
      github,
      clock,
      { debug: log, info: log, warn: log, error: log },
      { report: log },
    );
    const reactions = new ReviewReactions(
      commentRepository,
      deliveries,
      ids,
      clock,
    );
    const submitting = new SubmitReview(
      commentRepository,
      reviewRepository,
      { inTransaction: (work) => work() },
      ids,
      clock,
    );
    let working: Promise<void> = Promise.resolve();

    const hear = async (events: readonly DomainEvent[]) => {
      for (const event of events) {
        if (event instanceof ReviewSubmitted) {
          await reactions.onSubmitted(event);
        } else if (event instanceof IncludedCommentPosted) {
          await reactions.onCommentPosted(event);
        } else if (event instanceof IncludedCommentReturned) {
          await reactions.onCommentReturned(event);
        } else if (event instanceof ReviewCommentEdited) {
          await reactions.onEdited(event);
        } else if (event instanceof ReviewCommentDeleted) {
          await reactions.onDeleted(event);
        }
      }
    };
    const hearAll = async () => {
      while (heard.length > 0) {
        const events = heard;

        heard = [];
        await hear(events);
      }
    };
    const submit = (verdict: ReviewVerdict, body: string) =>
      submitting.submit({
        task: task(),
        repository: null,
        author: AUTHOR,
        verdict,
        body,
        reviewedCommit: HEAD,
      });
    const change = async (
      id: ReviewCommentId,
      to: (comment: ReviewComment) => ReviewComment,
    ) => {
      const comment = comments.get(id.value);

      if (comment) {
        await commentRepository.save(to(comment));
      }
    };
    const take = async (step: Step) => {
      if (isTry(step)) {
        time += ELEVEN_MINUTES;
        answer = step;
        savesFail = step === 'posted, but that cannot be saved';

        const stops = new Promise<void>((resolve) => {
          stopped = resolve;
        });
        let start: () => void = () => undefined;

        working = new Promise<void>((resolve) => {
          start = resolve;
        }).then(() => delivering.deliverDue());
        start();
        await Promise.race([working, stops]);
        savesFail = false;
        return;
      }

      switch (step) {
        case 'the slow answer comes': {
          const comes = comesNow;

          comesNow = null;
          // Whatever this server takes after it is answered at once.
          answer = 'posted';
          await comes?.();
          return;
        }
        case 'Ada edits a comment':
          await change(FIRST, (each) => each.edited('Better', ADA, now()));
          return;
        case 'Ada deletes the comment':
          await change(FIRST, (each) => each.deleted(ADA));
          return;
        case 'Ada submits again':
          await submit('comment', AGAIN);
          return;
        case 'the pull request is opened':
          opened = true;
      }
    };

    for (const id of review === 'one comment alone'
      ? [FIRST]
      : [FIRST, SECOND]) {
      comments.set(
        id.value,
        ReviewComment.draft({
          id,
          workspaceId: WORKSPACE,
          taskId: TASK,
          anchor: ReviewAnchor.onLines({
            path: 'src/a.ts',
            side: 'new',
            line: id === FIRST ? 3 : 8,
          }),
          body: id.value,
          author: AUTHOR,
          now: now(),
        }),
      );
    }
    await submit(review === 'one comment alone' ? 'comment' : 'approve', '');
    await hearAll();

    for (const step of steps) {
      const before = heard;

      heard = [];
      await take(step);
      if (heardLate) {
        const raised = heard;

        heard = [];
        await hear(before);
        heard = [...heard, ...raised];
      } else {
        await hearAll();
      }
    }
    opened = true;
    await hearAll();
    for (let left = 6; left > 0; left -= 1) {
      await take('posted');
      await hearAll();
    }

    const stateOf = (id: ReviewCommentId): string => {
      const comment = comments.get(id.value);

      if (!comment) {
        return 'none';
      }
      if (comment.sending) {
        return 'still on its way';
      }
      if (comment.state !== 'posted') {
        return comment.github && onGitHub.get(comment.github.id) !== ''
          ? `${comment.state}, still on GitHub`
          : comment.state;
      }

      const there = comment.github ? onGitHub.get(comment.github.id) : null;
      const its = comment.reviewId ? reviews.get(comment.reviewId.value) : null;

      return there === comment.body && its?.state === 'posted'
        ? `posted: ${comment.body}`
        : 'posted, and not there';
    };

    observe(
      'most posts of one review',
      Math.max(0, ...posts.values()) > 1 ? 'more than one' : 'one',
    );
    observe(
      'reviews',
      order.map((id) => reviews.get(id)?.state),
    );
    observe('comments', { first: stateOf(FIRST), second: stateOf(SECOND) });
  }),
  check: ({ review }, observations, expected): Verdict => {
    const isPosted = expected.reviews.some((each) => each === 'posted');
    const left = (body: string) => (isPosted ? `posted: ${body}` : 'draft');

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs(
        'most posts of one review',
        'posted at most once',
        seen(observations, 'most posts of one review'),
        'one',
      ) ??
      differs(
        'reviews',
        'every review ends',
        seen(observations, 'reviews'),
        expected.reviews,
      ) ??
      differs(
        'comments',
        'comments are where their review is',
        seen(observations, 'comments'),
        {
          first: expected.deleted
            ? 'deleted'
            : left(expected.edited ? 'Better' : 'comment_1'),
          second: review === 'one comment alone' ? 'none' : left('comment_2'),
        },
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
      name: 'posted twice',
      law: 'posted at most once',
      history: { enumerated: 1 },
      corrupt: saying('most posts of one review', 'more than one'),
    },
    {
      name: 'one never ends',
      law: 'every review ends',
      history: { enumerated: 1 },
      corrupt: saying('reviews', ['submitted']),
    },
    {
      name: 'a comment stays on its way',
      law: 'comments are where their review is',
      history: { enumerated: 1 },
      corrupt: saying('comments', { first: 'sending', second: 'sending' }),
    },
  ],
});
