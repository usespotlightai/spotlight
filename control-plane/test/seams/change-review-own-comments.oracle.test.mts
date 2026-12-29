// A comment of a review Spotlight posts, and an answer to it on GitHub. GitHub tells of both while Spotlight may not know
// the number of its own comment there yet.
//
//   answered, its number learned      // → one thread
//   another written on its line       // → both kept
//   both at the same time, unseen by each other  // → one thread
import type { ReceivedReviewComment } from '@change-review/application/contracts/received-review-comment.contract';
import type { WorkPort } from '@change-review/application/ports/work.port';
import { ReceiveReviewComment } from '@change-review/application/services/receive-review-comment.service';
import { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import { IncludedCommentPosted } from '@change-review/domain/events/included-comment-posted.event';
import { AuthorName } from '@change-review/domain/value-objects/author-name.vo';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import { ReviewId } from '@change-review/domain/value-objects/review-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import { reviewCommentsInMemory } from './review-comments-in-memory';

const NOW = new Date(Date.UTC(2026, 8, 30, 12));
const WORKSPACE = WorkspaceId.of('workspace_1');
const TASK = TaskId.of('task_1');
const REVIEW = ReviewId.of('review_1');
const OWN = ReviewCommentId.of('comment_own');
const ROOT = 300;
const ANSWER = 301;
const OTHER = 302;

const EVENTS = {
  'its number learned': null,
  written: { id: ROOT, action: 'created', body: '**Ada** via Spotlight: A' },
  'edited on GitHub': { id: ROOT, action: 'edited', body: 'B' },
  answered: { id: ANSWER, action: 'created', body: 'R' },
  'answer edited': { id: ANSWER, action: 'edited', body: 'S' },
  'another written on its line': { id: OTHER, action: 'created', body: 'N' },
} as const;

type Event = keyof typeof EVENTS;

// Two handled at the same time, neither seeing the other. The first one commits first.
const AT_ONCE = {
  'answered as its number is learned': ['answered', 'its number learned'],
  'its number learned as it is answered': ['its number learned', 'answered'],
} as const satisfies Record<string, readonly Event[]>;

type Step = Event | keyof typeof AT_ONCE;

const isAtOnce = (step: Step): step is keyof typeof AT_ONCE => step in AT_ONCE;

const eventsOf = (step: Step): readonly Event[] =>
  isAtOnce(step) ? AT_ONCE[step] : [step];

const NAMES = [
  'its number learned',
  'written',
  'edited on GitHub',
  'answered',
  'answer edited',
  'another written on its line',
  'answered as its number is learned',
  'its number learned as it is answered',
] as const satisfies readonly Step[];

const urlOf = (id: number): string =>
  `https://github.com/acme/web/pull/7#discussion_r${id}`;

oracleProperty({
  id: 'change-review-own-comments',
  law: {
    statement:
      'A comment Spotlight posts is kept once, also when GitHub tells of it before Spotlight knows its number there. One that someone else writes on its line is kept too, when Spotlight hears that it was written and it does not repeat those words. An answer to it is in its thread once Spotlight knows that number, also when it learns of both at the same time.',
    authority:
      "receive-review-comment.service.spec.ts: 'ignores its own copy of a comment that Spotlight is posting', 'stores no second copy when its own comment is edited on GitHub while Spotlight is posting it', 'threads a reply under the comment it answers' and 'where someone else writes on the line of a comment that Spotlight is posting'. review-reactions.handler.spec.ts: 'stores where GitHub put each comment its review contains' and 'threads an early answer and the replies to it, told of its answer'.",
    limits:
      "At most two events at the same time. Not what the comments say, nor their deletion. Two cases where someone's comment is missed are not in the histories. A comment on that line that Spotlight first hears of by its edit, while it does not know the number of its own there, is taken for its own copy. So is a new one on that line that contains the words Spotlight sent.",
  },
  owns: [
    'src/contexts/change-review/application/services/receive-review-comment.service.ts#ReceiveReviewComment.received',
    'src/contexts/change-review/application/events/handlers/review-reactions.handler.ts#ReviewReactions.onCommentPosted',
    'src/contexts/change-review/application/events/handlers/review-reactions.handler.ts#ReviewReactions.onKnownOnGitHub',
    'src/contexts/change-review/domain/aggregates/review-comment.aggregate.ts#ReviewComment.isCopiedBy',
    'src/contexts/change-review/domain/aggregates/review-comment.aggregate.ts#ReviewComment.threadedUnder',
  ],
  histories: sequences(NAMES, 5),
  label: (steps) => steps.join('; ') || 'nothing',
  resolve: (steps) => steps.map(eventsOf),
  model: (steps) => {
    const events = steps.flat();

    return {
      onItsLine: 1,
      others: events.includes('another written on its line') ? 1 : 0,
      answers:
        events.includes('answered') || events.includes('answer edited')
          ? [events.includes('its number learned') ? 'its thread' : 'its own']
          : [],
    };
  },
  driver: noting(async (steps, observe) => {
    const clock = { now: () => NOW, sleep: async () => undefined };
    const comments = reviewCommentsInMemory(clock, [
      ReviewComment.draft({
        id: OWN,
        workspaceId: WORKSPACE,
        taskId: TASK,
        anchor: ReviewAnchor.onLines({
          path: 'src/a.ts',
          side: 'new',
          line: 12,
        }),
        body: 'A',
        author: ReviewAuthor.person(
          UserId.of('user_ada'),
          AuthorName.of('Ada'),
        ),
        now: NOW,
      }).submittedIn(REVIEW),
    ]);
    const receiving = new ReceiveReviewComment(
      partial<WorkPort>({
        taskWithPullRequest: async (workspaceId, pullRequest) => ({
          id: TASK,
          workspaceId,
          teamId: null,
          pullRequests: [pullRequest],
          openPullRequests: [pullRequest],
          reviewedPullRequest: null,
          reviewing: false,
          currentRunId: null,
          working: false,
        }),
      }),
      comments.repository,
      { inTransaction: (work) => work() },
      comments.ids,
      clock,
    );

    const handle = async (name: Event): Promise<void> => {
      const heard = EVENTS[name];

      if (heard === null) {
        await comments.reactions.onCommentPosted(
          new IncludedCommentPosted(REVIEW, OWN, {
            id: ROOT,
            url: urlOf(ROOT),
          }),
        );
        return;
      }

      const received: ReceivedReviewComment = {
        action: heard.action,
        workspaceId: WORKSPACE,
        pullRequest: 'https://github.com/acme/web/pull/7',
        comment: {
          id: heard.id,
          url: urlOf(heard.id),
          path: 'src/a.ts',
          subject: 'line',
          side: 'new',
          line: 12,
          startLine: null,
          body: heard.body,
          inReplyToId: heard.id === ANSWER ? ROOT : null,
          login: 'octocat',
          writtenAt: NOW,
          updatedAt: NOW,
        },
      };

      await receiving.receive(received);
    };

    for (const events of steps) {
      await comments.overlapping(...events.map((name) => () => handle(name)));
    }

    const all = comments.all();
    const isAnswer = (each: ReviewComment) => each.github?.id === ANSWER;
    const isOther = (each: ReviewComment) => each.github?.id === OTHER;

    observe('comments', {
      onItsLine: all.filter((each) => !isAnswer(each) && !isOther(each)).length,
      others: all.filter(isOther).length,
      answers: all
        .filter(isAnswer)
        .map((each) =>
          each.threadRoot.equals(OWN) ? 'its thread' : 'its own',
        ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'comments',
      'kept once, with its answers',
      seen(observations, 'comments'),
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
      law: 'kept once, with its answers',
      history: { enumerated: 1 },
      corrupt: saying('comments', 'nothing'),
    },
  ],
});
