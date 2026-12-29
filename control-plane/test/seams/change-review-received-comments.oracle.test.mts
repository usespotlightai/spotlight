// The copy Spotlight keeps of a review comment written on GitHub, whatever order it hears of it in.
//
//   deleted, created            // → deleted
//   edited to B, created as A   // → B
//   reply, the comment it answers  // → one thread
//   both at the same time, unseen by each other  // → one thread
import type { ReceivedReviewComment } from '@change-review/application/contracts/received-review-comment.contract';
import type { WorkPort } from '@change-review/application/ports/work.port';
import { ReceiveReviewComment } from '@change-review/application/services/receive-review-comment.service';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import { reviewCommentsInMemory } from './review-comments-in-memory';

const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 30, hour));

const ROOT = 300;
const REPLY = 301;

// In the order they happened on GitHub.
const EVENTS = {
  written: { id: ROOT, action: 'created', body: 'A', hour: 1 },
  'edited to B': { id: ROOT, action: 'edited', body: 'B', hour: 2 },
  'edited to C': { id: ROOT, action: 'edited', body: 'C', hour: 3 },
  deleted: { id: ROOT, action: 'deleted', body: 'C', hour: 3 },
  answered: { id: REPLY, action: 'created', body: 'R', hour: 4 },
} as const;

type Heard = keyof typeof EVENTS;

// Two handled at the same time, neither seeing the other. The first one commits first.
const AT_ONCE = {
  'answered as it is written': ['answered', 'written'],
  'written as it is answered': ['written', 'answered'],
} as const satisfies Record<string, readonly Heard[]>;

type Step = Heard | keyof typeof AT_ONCE;

const isAtOnce = (step: Step): step is keyof typeof AT_ONCE => step in AT_ONCE;

const heardIn = (step: Step): readonly Heard[] =>
  isAtOnce(step) ? AT_ONCE[step] : [step];

// When Spotlight hears each step.
const hourOf = (step: number): number => 12 + step;

// What Spotlight keeps of where each is and who wrote it.
const placeOf = (id: number) => ({
  workspace: 'workspace_1',
  task: 'task_1',
  repository: 'web',
  path: 'src/a.ts',
  line: 12,
  url: `https://github.com/acme/web/pull/7#discussion_r${id}`,
  author: 'octocat',
});

const NAMES = [
  'written',
  'edited to B',
  'edited to C',
  'deleted',
  'answered',
  'answered as it is written',
  'written as it is answered',
] as const satisfies readonly Step[];

const receivedAs = (name: Heard): ReceivedReviewComment => {
  const { id, action, body, hour } = EVENTS[name];

  return {
    action,
    workspaceId: WorkspaceId.of('workspace_1'),
    pullRequest: 'https://github.com/acme/web/pull/7',
    comment: {
      id,
      url: `https://github.com/acme/web/pull/7#discussion_r${id}`,
      path: 'src/a.ts',
      subject: 'line',
      side: 'new',
      line: 12,
      startLine: null,
      body,
      inReplyToId: id === REPLY ? ROOT : null,
      login: 'octocat',
      writtenAt: at(id === REPLY ? 4 : 1),
      updatedAt: at(hour),
    },
  };
};

oracleProperty({
  id: 'change-review-received-comments',
  law: {
    statement:
      'The copy of a comment written on GitHub says what its latest edit said, is deleted once that is heard, and is there from whatever is heard of it first, on its line, with its author and link. It shows as edited since the time that Spotlight first heard the edit that it shows. A reply is in the thread of the comment it answers, also when Spotlight hears of both at the same time.',
    authority:
      "receive-review-comment.service.spec.ts: 'stores a comment made on GitHub, on its line', 'follows an edit and a deletion made on GitHub', 'threads a reply under the comment it answers' and 'stores nothing twice'. pull-request.aggregate.spec.ts: 'keeps a bot comment once, and keeps it deleted however late its creation arrives'. review-reactions.handler.spec.ts: 'threads an early answer and the replies to it, told of its answer'. review-comment.aggregate.spec.ts: 'starts as what it was first heard by' and 'follows edits and deletions made on GitHub', for the time it shows as edited since.",
    limits:
      'At most two events at the same time, about comments Spotlight did not post. Not edits of one second, which GitHub does not order, nor an edit back to earlier words: review-comment.aggregate.spec.ts has both.',
  },
  owns: [
    'src/contexts/change-review/application/services/receive-review-comment.service.ts#ReceiveReviewComment.receive',
    'src/contexts/change-review/application/services/receive-review-comment.service.ts#ReceiveReviewComment.received',
    'src/contexts/change-review/application/events/handlers/review-reactions.handler.ts#ReviewReactions.onKnownOnGitHub',
    'src/contexts/change-review/domain/aggregates/review-comment.aggregate.ts#ReviewComment.receive',
    'src/contexts/change-review/domain/aggregates/review-comment.aggregate.ts#ReviewComment.editedOnGitHub',
    'src/contexts/change-review/domain/aggregates/review-comment.aggregate.ts#ReviewComment.deletedOnGitHub',
  ],
  histories: sequences(NAMES, 5),
  label: (steps) => steps.join('; ') || 'nothing',
  resolve: (steps) => steps.map(heardIn),
  model: (steps) => {
    const names = steps.flat();
    const has = (name: Heard) => names.includes(name);
    const firstHeard = (name: Heard) =>
      hourOf(steps.findIndex((each) => each.includes(name)));
    const ofRoot = names.filter((each) => each !== 'answered');
    // What is said of a comment that was deleted no longer shows.
    const says = has('deleted')
      ? null
      : has('edited to C')
        ? 'C'
        : has('edited to B')
          ? 'B'
          : 'A';

    return {
      root:
        ofRoot.length > 0
          ? [
              {
                state: has('deleted') ? 'deleted' : 'posted',
                says,
                writtenAt: 1,
                editedAt:
                  says === 'B' || says === 'C'
                    ? firstHeard(`edited to ${says}`)
                    : null,
                ...placeOf(ROOT),
                thread: ROOT,
              },
            ]
          : [],
      reply: has('answered')
        ? [
            {
              state: 'posted',
              says: 'R',
              writtenAt: 4,
              editedAt: null,
              ...placeOf(REPLY),
              thread: ofRoot.length > 0 ? ROOT : REPLY,
            },
          ]
        : [],
    };
  },
  driver: noting(async (steps, observe) => {
    let handled = 0;
    const clock = {
      now: () => at(hourOf(handled)),
      sleep: async () => undefined,
    };
    const comments = reviewCommentsInMemory(clock);
    const receiving = new ReceiveReviewComment(
      partial<WorkPort>({
        taskWithPullRequest: async (workspaceId, pullRequest) => ({
          id: TaskId.of('task_1'),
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

    for (const names of steps) {
      await comments.overlapping(
        ...names.map((name) => () => receiving.receive(receivedAs(name))),
      );
      handled += 1;
    }

    const stored = comments.all();

    const keptOf = (id: number) =>
      stored
        .filter((each) => each.github?.id === id)
        .map((kept) => ({
          state: kept.state,
          says: kept.state === 'deleted' ? null : kept.body,
          writtenAt: kept.createdAt.getUTCHours(),
          // What a deleted one was no longer shows.
          editedAt:
            kept.state === 'deleted'
              ? null
              : (kept.editedAt?.getUTCHours() ?? null),
          workspace: kept.workspaceId.value,
          task: kept.taskId.value,
          repository: kept.anchor.repository?.value,
          path: kept.anchor.path.value,
          line: kept.anchor.lines?.line,
          url: kept.github?.url,
          author: kept.author.login,
          thread: stored.find((each) => each.id.equals(kept.threadRoot))?.github
            ?.id,
        }));

    observe('comments', { root: keptOf(ROOT), reply: keptOf(REPLY) });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'comments',
      'as GitHub has it',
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
      law: 'as GitHub has it',
      history: { enumerated: 1 },
      corrupt: saying('comments', 'nothing'),
    },
  ],
});
