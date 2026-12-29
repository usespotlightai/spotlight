// A review comment that Ada wrote in Spotlight and that is on GitHub, edited in both places. Spotlight sends her edits to
// GitHub, and hears of every edit there, its own included, in whatever order.
//
//   edited on GitHub, Ada edits, sent, both heard in that order  // → Ada's words
//   Ada edits, sent, edited on GitHub, the newest heard first    // → the words from GitHub
//   Ada edits, sent, Ada edits, GitHub refuses it, the rest heard // → Ada's newest words, in Spotlight only
import type { ReceivedReviewComment } from '@change-review/application/contracts/received-review-comment.contract';
import { ReviewPostingFailedError } from '@change-review/application/errors/review-posting-failed.error';
import { ReviewReactions } from '@change-review/application/events/handlers/review-reactions.handler';
import type { PeoplePort } from '@change-review/application/ports/people.port';
import type {
  LeasedReviewDelivery,
  ReviewDeliveriesPort,
  ReviewDelivery,
} from '@change-review/application/ports/review-deliveries.port';
import type { ReviewPostingPort } from '@change-review/application/ports/review-posting.port';
import type { WorkPort } from '@change-review/application/ports/work.port';
import { DeliverReviews } from '@change-review/application/services/deliver-reviews.service';
import { ReceiveReviewComment } from '@change-review/application/services/receive-review-comment.service';
import { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import { ReviewCommentEdited } from '@change-review/domain/events/review-comment-edited.event';
import type { ReviewCommentRepository } from '@change-review/domain/repositories/review-comment.repository';
import type { ReviewRepository } from '@change-review/domain/repositories/review.repository';
import { AuthorName } from '@change-review/domain/value-objects/author-name.vo';
import { DeliveryFailure } from '@change-review/domain/value-objects/delivery-failure.vo';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import { ReviewId } from '@change-review/domain/value-objects/review-id.vo';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const START = Date.UTC(2026, 8, 30, 12);
const WORKSPACE = WorkspaceId.of('workspace_1');
const TASK = TaskId.of('task_1');
const REVIEW = ReviewId.of('review_1');
const COMMENT = ReviewCommentId.of('comment_1');
const ADA = UserId.of('user_ada');
const PULL = 'https://github.com/acme/web/pull/7';
const ON_GITHUB = { id: 300, url: `${PULL}#discussion_r300` };

const STEPS = [
  'Ada edits',
  'sent',
  'sent, and heard before Spotlight notes it',
  'sent, and refused for good',
  'someone edits on GitHub',
  'someone puts back what Spotlight sent',
  'someone writes what was refused',
  'the oldest is heard',
  'the newest is heard',
] as const;

type Step = (typeof STEPS)[number];

// What is still to be heard at the end is heard in this order.
const ENDS = ['oldest first', 'newest first'] as const;

interface History {
  readonly steps: readonly Step[];
  readonly end: (typeof ENDS)[number];
}

const HER_WORDS: readonly (string | undefined)[] = ['B', 'C'];
const THEIR_WORDS: readonly (string | undefined)[] = ['X', 'Y'];
const MOST_STEPS = 7;

interface Told {
  readonly at: number;
  readonly bySpotlight: boolean;
}

interface Both {
  readonly onGitHub: string;
  readonly sent: string | null;
  readonly toSend: string | null;
  readonly hers: number;
  readonly theirs: number;
  readonly unheard: readonly Told[];
  // How many times the words on GitHub changed, and the last of those that Spotlight heard of.
  readonly changes: number;
  readonly heard: number;
  readonly refused: string | null;
  // Her refused words, for as long as they show.
  readonly kept: string | null;
  readonly putBack: boolean;
}

const BEGUN: Both = {
  onGitHub: 'A',
  sent: null,
  toSend: null,
  hers: 0,
  theirs: 0,
  unheard: [],
  changes: 0,
  heard: 0,
  refused: null,
  kept: null,
  putBack: false,
};

const writing = (now: Both, words: string, bySpotlight: boolean): Both => ({
  ...now,
  onGitHub: words,
  changes: now.changes + 1,
  unheard: [...now.unheard, { at: now.changes + 1, bySpotlight }],
});

// Refused words give way to what someone else wrote on GitHub, where that is the newest Spotlight heard of.
const hearing = (now: Both, which: 'oldest' | 'newest'): Both => {
  const at = which === 'oldest' ? 0 : now.unheard.length - 1;
  const told = now.unheard.find((_, index) => index === at);

  return told === undefined
    ? now
    : {
        ...now,
        unheard: now.unheard.filter((each) => each !== told),
        heard: Math.max(now.heard, told.at),
        kept: told.bySpotlight || told.at < now.heard ? now.kept : null,
      };
};

// What the rule says of both places after a step, or null where the step cannot happen.
const after = (now: Both, step: Step): Both | null => {
  switch (step) {
    case 'Ada edits': {
      const words = HER_WORDS[now.hers];

      return words === undefined
        ? null
        : { ...now, toSend: words, hers: now.hers + 1, kept: null };
    }
    case 'sent':
    case 'sent, and heard before Spotlight notes it': {
      if (now.toSend === null) {
        return null;
      }

      const sent = {
        ...writing(now, now.toSend, true),
        sent: now.toSend,
        toSend: null,
      };

      return step === 'sent' ? sent : hearing(sent, 'newest');
    }
    case 'sent, and refused for good':
      return now.toSend === null || now.putBack
        ? null
        : { ...now, toSend: null, refused: now.toSend, kept: now.toSend };
    case 'someone edits on GitHub': {
      const words = THEIR_WORDS[now.theirs];

      return words === undefined
        ? null
        : { ...writing(now, words, false), theirs: now.theirs + 1 };
    }
    case 'someone puts back what Spotlight sent':
      return now.sent === null ||
        now.sent === now.onGitHub ||
        now.refused !== null
        ? null
        : { ...writing(now, now.sent, false), putBack: true };
    case 'someone writes what was refused':
      return now.refused === null || now.refused === now.onGitHub
        ? null
        : writing(now, now.refused, false);
    case 'the oldest is heard':
      return now.unheard.length === 0 ? null : hearing(now, 'oldest');
    case 'the newest is heard':
      return now.unheard.length < 2 ? null : hearing(now, 'newest');
  }
};

const walks = (from: Both, most: number): (readonly Step[])[] =>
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

const last = (steps: readonly Step[]): Both =>
  steps.reduce<Both>((now, step) => after(now, step) ?? now, BEGUN);

const histories: readonly History[] = walks(BEGUN, MOST_STEPS).flatMap(
  (steps) =>
    ENDS.filter(
      (end) =>
        end === 'oldest first' ||
        last(steps).unheard.length + (last(steps).toSend === null ? 0 : 1) > 1,
    ).map((end) => ({ steps, end })),
);

oracleProperty({
  id: 'change-review-edits-on-both-sides',
  law: {
    statement:
      'A comment that is on GitHub says in Spotlight what it says on GitHub, once every edit is sent and heard, whoever edited it last, where, and in whatever order Spotlight hears of the edits. An edit made in Spotlight shows there until it is sent, and the one before it does not come back when Spotlight hears that it arrived. One that GitHub refuses for good stays in Spotlight, until Spotlight hears of a newer edit that someone else made on GitHub.',
    authority:
      "review-comment.aggregate.spec.ts: 'follows edits and deletions made on GitHub', 'never lets its own earlier edit undo a newer one', 'ignores an edit on GitHub older than its own edit that came back' and 'ignores an edit made on GitHub while its own is still pending'. deliver-reviews.service.spec.ts: 'carries an edit and a deletion to the comment on GitHub'.",
    limits:
      "One comment that nobody deletes, at most two edits by Ada and seven steps, each edit a minute after the last: GitHub does not order edits of one second. Every edit that is sent arrives or is refused for good, and GitHub tells of an edit only where the words change, which is the oracle's own assumption. Not an edit on GitHub that Spotlight hears of between its own arriving there and Spotlight noting that, nor two deliveries of one comment with an edit on GitHub between them, as after a failed one. That her first edit stays away is checked where nobody puts words back and GitHub refuses none, and nobody puts words back where GitHub refuses some.",
  },
  owns: [
    'src/contexts/change-review/domain/aggregates/review-comment.aggregate.ts#ReviewComment.editedOnGitHub',
    'src/contexts/change-review/domain/aggregates/review-comment.aggregate.ts#ReviewComment.editSent',
    'src/contexts/change-review/domain/aggregates/review-comment.aggregate.ts#ReviewComment.edited',
  ],
  histories,
  label: ({ steps, end }) => [...steps, `the rest ${end}`].join('; '),
  resolve: (history) => history,
  model: ({ steps, end }) => {
    const shownUntilSent: string[] = [];
    let now = BEGUN;

    for (const step of steps) {
      now = after(now, step) ?? now;
      if (now.toSend !== null) {
        shownUntilSent.push(now.toSend);
      }
    }

    const onGitHub = now.toSend ?? now.onGitHub;

    now = after(now, 'sent') ?? now;
    while (now.unheard.length > 0) {
      now = hearing(now, end === 'oldest first' ? 'oldest' : 'newest');
    }

    return { shownUntilSent, spotlight: now.kept ?? onGitHub, onGitHub };
  },
  driver: noting(async ({ steps, end }, observe) => {
    let firstCameBack = false;
    let minutes = 0;
    const clock = {
      now: () => new Date(START + minutes * 60_000),
      sleep: async () => undefined,
    };
    let stored = ReviewComment.draft({
      id: COMMENT,
      workspaceId: WORKSPACE,
      taskId: TASK,
      anchor: ReviewAnchor.onLines({ path: 'src/a.ts', side: 'new', line: 12 }),
      body: 'A',
      author: ReviewAuthor.person(ADA, AuthorName.of('Ada')),
      now: clock.now(),
    })
      .submittedIn(REVIEW)
      .postedAs(ON_GITHUB);

    stored.pullEvents();

    const due: ReviewDelivery[] = [];
    const deliveries = partial<ReviewDeliveriesPort>({
      enqueue: async (delivery) => void due.push(delivery),
      leaseDue: async (_now, leaseUntil) => {
        const next = due.shift();

        return next
          ? ({
              ...next,
              attempts: 0,
              leaseUntil,
              sendingSince: null,
            } satisfies LeasedReviewDelivery)
          : null;
      },
      delivered: async () => undefined,
      failed: async () => undefined,
    });
    const task = {
      id: TASK,
      workspaceId: WORKSPACE,
      teamId: null,
      pullRequests: [PullRequestUrl.of(PULL)],
      openPullRequests: [PullRequestUrl.of(PULL)],
      reviewedPullRequest: null,
      reviewing: false,
      currentRunId: null,
      working: false,
    };
    let generated = 0;
    const ids = { generate: () => `id_${(generated += 1)}` };
    const comments = partial<ReviewCommentRepository>({
      find: async () => stored,
      onGitHub: async () => stored,
      save: async (comment) => {
        stored = comment;
        for (const event of comment.pullEvents()) {
          if (event instanceof ReviewCommentEdited) {
            await reactions.onEdited(event);
          }
        }
      },
    });
    const reactions = new ReviewReactions(comments, deliveries, ids, clock);
    const work = partial<WorkPort>({
      task: async () => task,
      taskWithPullRequest: async () => task,
    });
    const receiving = new ReceiveReviewComment(
      work,
      comments,
      { inTransaction: (inside) => inside() },
      ids,
      clock,
    );

    let onGitHub = 'A';
    let sent: string | null = null;
    let theirs = 0;
    let hers = 0;
    let heardAtOnce = false;
    let refuses = false;
    let refused = '';
    const unheard: ReceivedReviewComment[] = [];

    // GitHub tells of an edit only where the words change.
    const writtenOnGitHub = (body: string): void => {
      minutes += 1;
      if (body === onGitHub) {
        return;
      }
      onGitHub = body;
      unheard.push({
        action: 'edited',
        workspaceId: WORKSPACE,
        pullRequest: PULL,
        comment: {
          ...ON_GITHUB,
          path: 'src/a.ts',
          subject: 'line',
          side: 'new',
          line: 12,
          startLine: null,
          body,
          inReplyToId: null,
          login: 'octocat',
          writtenAt: new Date(START),
          updatedAt: clock.now(),
        },
      });
    };
    const hear = async (told: ReceivedReviewComment | undefined) => {
      minutes += 1;
      if (told) {
        await receiving.receive(told);
      }
    };
    const delivering = new DeliverReviews(
      deliveries,
      partial<ReviewRepository>({}),
      comments,
      work,
      { isConnected: async () => true },
      partial<PeoplePort>({ find: async () => null }),
      partial<ReviewPostingPort>({
        edit: async ({ body }) => {
          if (refuses) {
            refused = body;
            throw new ReviewPostingFailedError(
              DeliveryFailure.of('github-rejected'),
            );
          }

          const before = unheard.length;

          writtenOnGitHub(body);
          sent = body;
          if (heardAtOnce && unheard.length > before) {
            await hear(unheard.pop());
          }
        },
      }),
      clock,
      partial<LoggerPort>({ warn: () => undefined }),
      partial<ErrorReportsPort>({ report: () => undefined }),
    );

    const lookedAt = (): void => {
      firstCameBack ||= hers === 2 && stored.body === HER_WORDS[0];
    };
    const take = async (step: Step): Promise<void> => {
      minutes += 1;
      switch (step) {
        case 'Ada edits':
          await comments.save(
            stored.edited(HER_WORDS[hers] ?? '', ADA, clock.now()),
          );
          hers += 1;
          return;
        case 'sent':
        case 'sent, and heard before Spotlight notes it':
          heardAtOnce = step !== 'sent';
          await delivering.deliverDue();
          heardAtOnce = false;
          return;
        case 'sent, and refused for good':
          refuses = true;
          await delivering.deliverDue();
          refuses = false;
          return;
        case 'someone edits on GitHub':
          writtenOnGitHub(THEIR_WORDS[theirs] ?? '');
          theirs += 1;
          return;
        case 'someone puts back what Spotlight sent':
          writtenOnGitHub(sent ?? '');
          return;
        case 'someone writes what was refused':
          writtenOnGitHub(refused);
          return;
        case 'the oldest is heard':
          await hear(unheard.shift());
          return;
        case 'the newest is heard':
          await hear(unheard.pop());
      }
    };

    const shownUntilSent: string[] = [];

    for (const step of steps) {
      await take(step);
      lookedAt();
      if (due.length > 0) {
        shownUntilSent.push(stored.body);
      }
    }

    await delivering.deliverDue();
    while (unheard.length > 0) {
      await take(
        end === 'oldest first' ? 'the oldest is heard' : 'the newest is heard',
      );
      lookedAt();
    }

    observe('until sent', shownUntilSent);
    observe('her first edit came back', firstCameBack);
    observe('at last', { spotlight: stored.body, gitHub: onGitHub });
  }),
  check: ({ steps }, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'until sent',
      'an edit shows until it is sent',
      seen(observations, 'until sent'),
      expected.shownUntilSent,
    ) ??
    (steps.includes('someone puts back what Spotlight sent') ||
    steps.includes('sent, and refused for good')
      ? null
      : differs(
          'her first edit came back',
          'an earlier edit stays away',
          seen(observations, 'her first edit came back'),
          false,
        )) ??
    differs(
      'at last',
      'both places say the same',
      seen(observations, 'at last'),
      { spotlight: expected.spotlight, gitHub: expected.onGitHub },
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
      name: 'an edit does not show',
      law: 'an edit shows until it is sent',
      history: { enumerated: 1 },
      corrupt: saying('until sent', []),
    },
    {
      name: 'her first edit comes back',
      law: 'an earlier edit stays away',
      history: { enumerated: 1 },
      corrupt: saying('her first edit came back', true),
    },
    {
      name: 'Spotlight says something else',
      law: 'both places say the same',
      history: { enumerated: 1 },
      corrupt: saying('at last', { spotlight: 'A', gitHub: 'B' }),
    },
  ],
});
