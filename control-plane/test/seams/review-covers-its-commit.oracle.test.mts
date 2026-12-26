import { SubmitReviewHandler } from '@change-review/application/commands/handlers/submit-review.handler';
import { SubmitReviewCommand } from '@change-review/application/commands/submit-review.command';
// What a review becomes on GitHub, whatever happens to the pull request between the click and the posting.
//
//   approve b, posted              // → an approval of b
//   approve b, push c, posted      // → a comment on b, which says that it approves b
//   approve b, force push c, posted  // → that comment, on c
import type { WorkPort } from '@change-review/application/ports/work.port';
import { AgentReviews } from '@change-review/application/services/agent-reviews.service';
import { ReviewedCommits } from '@change-review/application/services/reviewed-commits.service';
import { SubmitReview } from '@change-review/application/services/submit-review.service';
import type { TeamWorkAccess } from '@change-review/application/services/team-work-access.service';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import {
  REVIEW_VERDICTS,
  type ReviewVerdict,
} from '@change-review/domain/aggregates/review.aggregate';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import { AuthorName } from '@change-review/domain/value-objects/author-name.vo';
import { commitSha } from '@change-review/domain/value-objects/commit-sha.fake-spec';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import { Work } from '@change-review/infrastructure/acl/work.adapter';
import type {
  RunFacts,
  RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import type { RunLeasesPort } from '@runs/application/ports/run-leases.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { DispatchedRunsPort } from '@work/application/ports/dispatched-runs.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { TrialPlannedMemoriesPort } from '@work/application/ports/trial-planned-memories.port';
import type { WorkTaskLookupPort } from '@work/application/ports/work-task-lookup.port';
import { WorkRunLookup } from '@work/application/services/work-run-lookup.service';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';

import {
  GitHubReviewsInMemory,
  type Trouble,
} from './github-reviews-in-memory';
import { noting, saying, seen, sequences } from './histories';
import {
  ReviewDeliveriesInMemory,
  TASK,
  WORKSPACE,
} from './review-deliveries-in-memory';

// Who reviews, and what they had before them. Every one of them saw commit b.
const REVIEWERS = {
  'a person, on a pushed change': { knows: true },
  'a person, on the change of a run': { knows: true },
  'a person, on the change of an earlier turn': { knows: false },
  'a person, on the change of a turn that told no commits': { knows: false },
  'a person, on a page that does not say': { knows: false },
  'an agent': { knows: true },
  'an agent, in a later turn': { knows: false },
} as const;

type Reviewer = keyof typeof REVIEWERS;

const REVIEWER_NAMES = [
  'a person, on a pushed change',
  'a person, on the change of a run',
  'a person, on the change of an earlier turn',
  'a person, on the change of a turn that told no commits',
  'a person, on a page that does not say',
  'an agent',
  'an agent, in a later turn',
] as const satisfies readonly Reviewer[];

const isAgent = (reviewer: Reviewer) => reviewer.startsWith('an agent');

const HAPPENS = [
  'push',
  'force push',
  'back to b',
  'posting',
  'posting fails',
  'posting is cut off',
] as const;

const RACE = 'posting as a force push comes';

type Step = (typeof HAPPENS)[number] | typeof RACE | 'opens the pull request';

interface History {
  readonly verdict: ReviewVerdict;
  readonly reviewer: Reviewer;
  readonly own: boolean;
  readonly opened: boolean;
  readonly steps: readonly Step[];
}

const reviewed = (
  reviewers: readonly Reviewer[],
  rest: Omit<History, 'verdict' | 'reviewer' | 'steps'>,
  lives: readonly (readonly Step[])[],
): readonly History[] =>
  REVIEW_VERDICTS.flatMap((verdict) =>
    reviewers.flatMap((reviewer) =>
      lives.map((steps) => ({ ...rest, verdict, reviewer, steps })),
    ),
  );

const LIVES: readonly (readonly Step[])[] = sequences<Step>(
  [...HAPPENS, RACE],
  3,
);

// Up to three steps, with the pull request opened before, between or after them.
const OPENED_LATE = sequences<Step>(HAPPENS, 3).flatMap((steps) =>
  [...steps, null].map((_, at): readonly Step[] => [
    ...steps.slice(0, at),
    'opens the pull request',
    ...steps.slice(at),
  ]),
);

// The commits that pushes bring, in turn.
const PUSHED = ['c', 'd', 'e', 'f'];

const TROUBLES: Partial<Record<Step, Trouble>> = {
  'posting fails': 'unavailable',
  'posting is cut off': 'cut off after taking it',
};

const isPosting = (step: Step) => step.startsWith('posting');

const named = (letter: string) => `\`${letter.repeat(7)}\``;

const SUMMARY = 'My summary.';

const COMMENT_IN_BODY = '\n\n---\n\n**`src/a.ts` line 2**\n\nName this.';

const EVENTS: Record<ReviewVerdict, string> = {
  comment: 'COMMENT',
  approve: 'APPROVE',
  'request-changes': 'REQUEST_CHANGES',
};

// The table of the decision, with its texts.
const arrivesAs = (
  { verdict, own, reviewer }: History,
  head: string,
  commits: readonly string[],
) => {
  const covers = REVIEWERS[reviewer].knows ? 'b' : null;
  const moved = covers !== null && covers !== head;
  const approval = verdict === 'approve' && covers === head;
  const takesVerdict = verdict === 'approve' ? approval : true;
  const refusedAsOwn = own && takesVerdict && verdict !== 'comment';
  const opening = [
    refusedAsOwn && verdict === 'approve' && '**Approves.**',
    refusedAsOwn && verdict === 'request-changes' && '**Requests changes.**',
    verdict === 'approve' &&
      moved &&
      `**Approves commit ${named('b')}.** The pull request is now at ${named(head)}, which this review doesn’t cover, so Spotlight posted it as a comment and not as an approval.`,
    verdict === 'approve' &&
      covers === null &&
      '**Approves.** Spotlight doesn’t know which commit this review covers, so it posted it as a comment and not as an approval.',
    verdict !== 'approve' &&
      moved &&
      `This review covers commit ${named('b')}. The pull request is now at ${named(head)}.`,
    SUMMARY,
  ].filter((each) => typeof each === 'string');

  return {
    event: takesVerdict && !refusedAsOwn ? EVENTS[verdict] : 'COMMENT',
    commit: moved && commits.includes('b') ? 'b' : head,
    head,
    body: opening.join('\n\n') + (moved ? COMMENT_IN_BODY : ''),
    onLines: moved ? 0 : 1,
  };
};

type Arrived = ReturnType<typeof arrivesAs>;

const outcomeOf = (history: History) => {
  let commits: readonly string[] = ['b'];
  let pushes = 0;
  let { opened } = history;
  let arrived: Arrived | null = null;
  let state = 'submitted';

  // Whatever happened, Spotlight comes to post it once more in the end.
  for (const step of [...history.steps, 'posting'] as const) {
    const next = PUSHED[pushes] ?? '';

    if (step === 'push') {
      commits = [...commits, next];
      pushes += 1;
    } else if (step === 'force push') {
      commits = [next];
      pushes += 1;
    } else if (step === 'back to b') {
      commits = ['b'];
    } else if (step === 'opens the pull request') {
      opened = true;
    } else if (opened && !arrived && step !== 'posting fails') {
      if (step === RACE) {
        commits = [next];
        pushes += 1;
      }
      arrived = arrivesAs(history, commits[commits.length - 1] ?? '', commits);
      // Nobody knows whether GitHub took it, so it is not sent again.
      state = step === 'posting is cut off' ? 'failed' : 'posted';
    }
  }

  return { reviews: arrived ? [arrived] : [], state };
};

const ADA = UserId.of('user_ada');
const RUN = RunId.of('run_1');

const TURN_STARTED = new Date('2026-12-26T07:00:00.000Z');
const BEFORE_IT = new Date('2026-12-26T06:00:00.000Z');
const DURING_IT = new Date('2026-12-26T08:00:00.000Z');

const stacks: Partial<Record<Reviewer, ChangeStack>> = {
  'a person, on a pushed change': partial<ChangeStack>({
    origin: StackOrigin.push(commitSha('b'), null),
    runId: null,
    taskId: TASK,
    repository: RepositoryName.of('web'),
    startedAt: DURING_IT,
  }),
  'a person, on the change of a run': partial<ChangeStack>({
    origin: StackOrigin.run(RUN),
    runId: RUN,
    taskId: TASK,
    repository: RepositoryName.of('web'),
    startedAt: DURING_IT,
  }),
  'a person, on the change of a turn that told no commits':
    partial<ChangeStack>({
      origin: StackOrigin.run(RUN),
      runId: RUN,
      taskId: TASK,
      repository: RepositoryName.of('web'),
      startedAt: DURING_IT,
    }),
  'a person, on the change of an earlier turn': partial<ChangeStack>({
    origin: StackOrigin.run(RUN),
    runId: RUN,
    taskId: TASK,
    repository: RepositoryName.of('web'),
    startedAt: BEFORE_IT,
  }),
};

// The run of the page ended at b, or, after another turn, at c. An agent's run began at b, or, in a later turn, somewhere it did not say.
const LATER_TURN: readonly Reviewer[] = [
  'an agent, in a later turn',
  'a person, on the change of a turn that told no commits',
];

const factsFor = (reviewer: Reviewer): RunFacts =>
  partial<RunFacts>({
    runId: RUN,
    attempt: LATER_TURN.includes(reviewer) ? 2 : 1,
    startedAt: TURN_STARTED,
    working: isAgent(reviewer),
    failed: false,
    startedFrom: {
      archiveId: null,
      archiveRestoredFrom: null,
      attempt: 1,
      at: TURN_STARTED,
      checkouts: [
        { path: 'docs', commit: 'e'.repeat(40) },
        { path: 'web', commit: (isAgent(reviewer) ? 'b' : 'a').repeat(40) },
      ],
    },
    endHeadsAttempt: 1,
    endHeads: [
      { path: 'docs', commit: 'e'.repeat(40) },
      {
        path: 'web',
        commit: (reviewer === 'a person, on the change of a run'
          ? 'b'
          : 'c'
        ).repeat(40),
      },
    ],
  });

const workOf = (
  reviewer: Reviewer,
  spotlight: ReviewDeliveriesInMemory,
): WorkPort => {
  const work = new Work(
    new WorkRunLookup(
      partial<RunFactsPort>({ of: async () => [factsFor(reviewer)] }),
      partial<RunLeasesPort>({}),
      partial<DispatchedRunsPort>({}),
      partial<TaskRepository>({}),
      partial<ChatRepository>({}),
      partial<LineMapsPort>({}),
      partial<RunJournalReaderPort>({}),
      partial<RunJournalReadingsPort>({}),
      partial<TrialPlannedMemoriesPort>({}),
    ),
    partial<WorkTaskLookupPort>({}),
  );

  return partial<WorkPort>({
    commitsOfTurn: (runId) => work.commitsOfTurn(runId),
    task: async () => spotlight.task,
  });
};

const submitted = async (
  { reviewer, verdict }: History,
  spotlight: ReviewDeliveriesInMemory,
): Promise<void> => {
  const author = isAgent(reviewer)
    ? ReviewAuthor.agent(RUN)
    : ReviewAuthor.person(ADA, AuthorName.of('Ada'));
  const work = workOf(reviewer, spotlight);
  const ids = { generate: () => 'review_1' };
  const submitting = new SubmitReview(
    spotlight.commentRepository,
    spotlight.reviewRepository,
    { inTransaction: (inside) => inside() },
    ids,
    spotlight.clock,
  );
  const commits = new ReviewedCommits(
    partial<ChangeStackRepository>({
      find: async () => stacks[reviewer] ?? null,
    }),
    work,
  );

  await spotlight.commentRepository.save(
    ReviewComment.draft({
      id: ReviewCommentId.of('comment_1'),
      workspaceId: WORKSPACE,
      taskId: TASK,
      anchor: ReviewAnchor.onLines({ path: 'src/a.ts', side: 'new', line: 2 }),
      body: 'Name this.',
      author,
      now: spotlight.clock.now(),
    }),
  );

  if (isAgent(reviewer)) {
    await new AgentReviews(
      work,
      spotlight.commentRepository,
      submitting,
      commits,
      ids,
      spotlight.clock,
    ).submit({ runId: RUN, taskId: TASK }, { verdict, body: SUMMARY });

    return;
  }

  await new SubmitReviewHandler(
    partial<TeamWorkAccess>({
      actingInReview: async () => ({ task: spotlight.task, by: ADA, author }),
    }),
    submitting,
    commits,
  ).execute(
    new SubmitReviewCommand(
      'team_1',
      TASK.value,
      ADA.value,
      verdict,
      SUMMARY,
      null,
      stacks[reviewer] ? 'stack_1' : null,
    ),
  );
};

const approvalsOf = (reviews: unknown): readonly unknown[] =>
  Array.isArray(reviews)
    ? reviews.filter(
        (each: { readonly event?: unknown }) => each.event === 'APPROVE',
      )
    : [];

oracleProperty({
  id: 'review-covers-its-commit',
  law: {
    statement:
      'An approval on GitHub names the commit that its author saw, and is sent only while the pull request is at that commit. Every other approval arrives as a comment that says why. A comment or a request for changes keeps its verdict and says which commit it covers once the pull request is at another one. A review goes on the commit it covers, or on the head where the pull request no longer has that commit or nobody knows it, and its comments go on their lines unless the pull request is at another commit than the one it covers. It arrives once, however often posting fails.',
    authority:
      "review-coverage.spec.ts: 'approves the commit the review covers while the pull request is at it', 'comments that it approves the earlier commit where the pull request has moved on', 'comments that it approves where nobody knows which commit it covers'. review-covers-its-commit.spec.ts: 'covers its own commit however long the review waits for the pull request', 'looks at the head again when it tries again after a push', 'comments on the head, naming the commit it covers, where a force push removed that commit'. reviewed-commit.spec.ts: 'is unknown for the stack of an earlier turn, as the run went on to another commit'.",
    limits:
      'One review with one comment on a line. GitHub is a copy in memory that refuses a commit the pull request does not have; whether GitHub itself does was not tried. Not a push that leaves the reviewed commit in the pull request between the reading of the head and the posting, which no caller can rule out: the approval then still names the commit that was seen. Not a run whose change held work it never committed. Not the page: which change it names, and what it does when a newer one arrives, has tests of its own there. The facts of a run come ready made: that it notes which turn told its last commits, and that a change of another task or repository is refused, have specs only.',
  },
  owns: [
    'src/contexts/change-review/domain/services/review-coverage.ts#reviewOn',
    'src/contexts/change-review/domain/services/reviewed-commit.ts#commitShownBy',
    'src/contexts/change-review/domain/services/reviewed-commit.ts#commitReviewedIn',
    'src/contexts/change-review/application/services/reviewed-commits.service.ts#ReviewedCommits.onPage',
    'src/contexts/change-review/application/services/reviewed-commits.service.ts#ReviewedCommits.byAgent',
    'src/contexts/change-review/application/services/deliver-reviews.service.ts#DeliverReviews.postReview',
    'src/contexts/work/application/services/work-run-lookup.service.ts#WorkRunLookup.latestTurnOf',
    'src/contexts/github/infrastructure/github/github-pull-request-reviews.ts#GitHubPullRequestReviews.submit',
  ],
  histories: [
    ...reviewed(REVIEWER_NAMES, { own: false, opened: true }, LIVES),
    ...reviewed(
      ['a person, on a pushed change', 'a person, on a page that does not say'],
      { own: true, opened: true },
      LIVES,
    ),
    ...reviewed(
      ['a person, on a pushed change', 'a person, on a page that does not say'],
      { own: false, opened: false },
      OPENED_LATE,
    ),
  ],
  label: ({ verdict, reviewer, own, opened, steps }) =>
    `${verdict} by ${reviewer}${own ? ', on their own pull request' : ''}${opened ? '' : ', before the pull request'}: ${steps.join(', ') || 'nothing'}`,
  model: outcomeOf,
  driver: noting(async (history, observe) => {
    const github = new GitHubReviewsInMemory('b'.repeat(40), history.own);
    const spotlight = new ReviewDeliveriesInMemory(isAgent(history.reviewer));
    let pushes = 0;

    if (!history.opened) {
      spotlight.withoutPullRequest();
    }

    await submitted(history, spotlight);

    for (const step of [...history.steps, 'posting'] as const) {
      if (step === 'push') {
        github.push((PUSHED[pushes] ?? '').repeat(40));
        pushes += 1;
      } else if (step === 'force push') {
        github.forcePush((PUSHED[pushes] ?? '').repeat(40));
        pushes += 1;
      } else if (step === 'back to b') {
        github.forcePush('b'.repeat(40));
      } else if (isPosting(step)) {
        const racing = (PUSHED[pushes] ?? '').repeat(40);

        if (step === RACE) {
          github.forcePushBeforeTheNextReview(racing);
        }
        github.answersWith(TROUBLES[step] ?? null);
        await spotlight.deliverDue();
        github.nothingRaces();
        pushes += github.head === racing ? 1 : 0;
      } else {
        spotlight.opensPullRequest();
      }
    }

    observe(
      'reviews',
      github.reviews.map((each) => ({
        ...each,
        commit: each.commit.slice(0, 1),
        head: each.head.slice(0, 1),
      })),
    );
    observe('state', spotlight.reviews.get('review_1')?.state);
  }),
  check: ({ reviewer }, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'approvals',
      'approves only the commit seen, at the head',
      approvalsOf(seen(observations, 'reviews')).filter(
        (each) =>
          !(
            REVIEWERS[reviewer].knows &&
            JSON.stringify(each).includes('"commit":"b"') &&
            JSON.stringify(each).includes('"head":"b"')
          ),
      ),
      [],
    ) ??
    differs(
      'reviews',
      'arrives once, as the table says',
      seen(observations, 'reviews'),
      expected.reviews,
    ) ??
    differs(
      'state',
      'known in Spotlight as it went',
      seen(observations, 'state'),
      expected.state,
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
      name: 'a commit nobody saw is approved',
      law: 'approves only the commit seen, at the head',
      history: { enumerated: 1 },
      corrupt: saying('reviews', [
        { event: 'APPROVE', commit: 'c', head: 'c', body: SUMMARY, onLines: 1 },
      ]),
    },
    {
      name: 'nothing arrives',
      law: 'arrives once, as the table says',
      history: { enumerated: 1 },
      corrupt: saying('reviews', []),
    },
    {
      name: 'Spotlight does not know that it arrived',
      law: 'known in Spotlight as it went',
      history: { enumerated: 1 },
      corrupt: saying('state', 'submitted'),
    },
  ],
});
