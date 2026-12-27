import { isOutsideAuthor } from '@github/application/contracts/author-association.contract';
import type { GitHubComment } from '@github/application/dto/github-comment.dto';
import type { PullRequestActivity } from '@github/application/dto/pull-request-activity.dto';
import type { GitHubMentionsPort } from '@github/application/ports/github-mentions.port';
import type { GitHubWebhooksPort } from '@github/application/ports/github-webhooks.port';
import type {
  ConflictedPullRequest,
  GitHubHappeningsPort,
  ReconciledClose,
  RefusedRerun,
} from '@integrations/application/ports/github-happenings.port';
import type {
  Delivered,
  HappeningDeclaration,
  UnverifiedDelivery,
  WebhookProviderPort,
  WebhookReading,
} from '@integrations/application/ports/webhook-provider.port';
import {
  closes,
  type PullRequestActivityFacts,
  type PullRequestHappening,
  PullRequestHappenings,
  type ReportedActivity,
  type ReviewTrigger,
} from '@integrations/domain/services/pull-request-happenings';
import { HappeningName } from '@integrations/domain/value-objects/happening-name.vo';
import { failedChecksMessage } from '@integrations/infrastructure/webhooks/failed-checks.message';
import type { ThreadedGitHubMarkdown } from '@integrations/infrastructure/webhooks/threaded-github-markdown';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  type AsksAgentPayload,
  GITHUB_THREAD_MARK,
  type Happened,
  PULL_REQUEST_MARK,
  REVIEW_MARK,
  REVIEW_ROLE,
} from '@work/application/contracts/happenings.contract';

const raised = (input: {
  key: string;
  label: string;
  summary: string;
  answers?: boolean;
}): HappeningDeclaration => ({
  happening: HappeningName.of(input.key),
  label: input.label,
  summary: input.summary,
  answers: input.answers ?? false,
});

const REVIEW_REQUEST_RAISED: Readonly<
  Record<ReviewTrigger, HappeningDeclaration>
> = {
  opened: raised({
    key: 'github.pull_request.opened',
    label: 'Pull request opened',
    summary: 'A pull request was opened for review.',
  }),
  mentioned: raised({
    key: 'github.pull_request.mentioned',
    label: 'Mentioned on a pull request',
    summary: 'Somebody mentioned Spotlight on the pull request.',
    answers: true,
  }),
  labelled: raised({
    key: 'github.pull_request.labelled',
    label: 'Labelled on a pull request',
    summary: 'Somebody labelled the pull request for Spotlight.',
  }),
};

const RAISED: Readonly<Record<ReportedActivity, HappeningDeclaration>> = {
  merged: raised({
    key: 'github.pull_request.merged',
    label: 'Pull request merged',
    summary: 'The pull request was merged.',
  }),
  commented: raised({
    key: 'github.pull_request.commented',
    label: 'Pull request commented on',
    summary: 'The pull request was commented on.',
    answers: true,
  }),
  'changes-requested': raised({
    key: 'github.pull_request.changes-requested',
    label: 'Changes requested',
    summary: 'Changes were requested on the pull request.',
    answers: true,
  }),
  'checks-failed': raised({
    key: 'github.checks.failed',
    label: 'Checks failed',
    summary: 'The checks failed on the pull request.',
  }),
  'closed-unmerged': raised({
    key: 'github.pull_request.closed-unmerged',
    label: 'Pull request closed unmerged',
    summary: 'The pull request was closed without being merged.',
  }),
  conflicted: raised({
    key: 'github.pull_request.conflicted',
    label: 'Pull request conflicts',
    summary: 'The pull request conflicts with its base branch.',
  }),
};

const failedChecksOf = (event: PullRequestActivity): Happened['message'] => {
  const body = failedChecksMessage({
    checks: event.failedChecks,
    conclusion: event.checkSuite?.conclusion ?? null,
    base: event.checkSuite?.base ?? null,
    baseChecks: event.baseChecks,
  });

  // The checks of the repository say it, about a branch that Spotlight pushed.
  return nonEmpty(body) ? { body, fromRepository: true } : null;
};

const fromRepository = ({ speaker }: PullRequestActivity): boolean =>
  speaker !== null && (!speaker.outside || speaker.repositoryIsPrivate);

const conflictOf = (conflict: ConflictedPullRequest): Happened['message'] => ({
  body: `The pull request conflicts with ${conflict.base}. Rebase the branch on ${conflict.base} and push it.`,
  spotlightAuthored: true,
});

const messageOf = (
  event: PullRequestActivity,
  verdict: string | null = null,
): Happened['message'] =>
  event.reviewComment
    ? {
        body: [verdict, event.reviewComment.body].filter(Boolean).join('\n\n'),
        path: event.reviewComment.path,
        from: event.reviewComment.from,
        to: event.reviewComment.to,
        reviewComment: event.reviewComment.id,
        pullRequest: event.pullRequest,
        ...(fromRepository(event) ? { fromRepository: true } : {}),
      }
    : null;

// What a routine of an agent can match.
const statedOf = (said: {
  pullRequest: string | null;
  branch: string | null;
  repository?: string | null;
  label?: string | null;
  author?: string | null;
}): NonNullable<Happened['facts']> => {
  const repository =
    said.repository ??
    (nonEmpty(said.pullRequest)
      ? PullRequestUrl.of(said.pullRequest).repository?.value
      : null);

  return Object.fromEntries(
    Object.entries({
      repository,
      branch: said.branch,
      pull_request: said.pullRequest,
      label: said.label,
      author: said.author,
    }).flatMap(([field, value]) => (nonEmpty(value) ? [[field, value]] : [])),
  );
};

const statedIn = (event: PullRequestActivity): NonNullable<Happened['facts']> =>
  statedOf({
    pullRequest: event.pullRequest,
    branch: event.branch,
    repository: event.checkSuite?.repository ?? null,
    label: event.label,
    author: event.details?.author ?? null,
  });

const factsOf = (event: PullRequestActivity): PullRequestActivityFacts => ({
  activity: event.activity,
  pullRequest: nonEmpty(event.pullRequest)
    ? PullRequestUrl.of(event.pullRequest)
    : null,
  branch: event.branch,
  labelled: nonEmpty(event.label),
  openingLabel: event.labelledWithOpening ? event.label : null,
  described: event.details !== null,
  body: nonEmpty(event.details?.body) ? event.details.body : null,
  comment: event.reviewComment ? event.reviewComment.body : null,
  closedAt: event.closedAt,
  suite: event.checkSuite,
});

type ReviewRequest = Extract<PullRequestHappening, { kind: 'review-request' }>;

type ReportedHappening = Extract<PullRequestHappening, { kind: 'activity' }>;

interface Report {
  readonly message: Happened['message'];
  readonly ourOwn: boolean;
  readonly closedPullRequest: string | null;
  readonly closedByBot?: boolean;
  readonly closedAt?: Date | null;
  readonly occurrence: string | null;
  readonly facts: NonNullable<Happened['facts']>;
}

const reviewRequested = (
  event: PullRequestActivity,
  happening: ReviewRequest,
  details: NonNullable<PullRequestActivity['details']>,
): Happened => {
  const { trigger } = happening;
  const pullRequest = happening.pullRequest.value;
  const marks = [{ kind: REVIEW_MARK, value: pullRequest }];
  const raising = REVIEW_REQUEST_RAISED[trigger];

  return {
    happening: raising.happening.value,
    summary: raising.summary,
    answers: raising.answers,
    state: 'raised',
    correlationKeys: { branch: null, marks },
    facts: statedIn(event),
    message: happening.carriesComment ? messageOf(event) : null,
    ourOwn: event.ignoredAsBot,
    opens: {
      lineRole: REVIEW_ROLE,
      station: null,
      title: details.title,
      description: happening.description,
      assignEmail: null,
      marks,
      review: {
        trigger,
        label: event.label,
        pullRequest,
        author: details.author,
        outside: isOutsideAuthor(details.authorAssociation),
        draft: details.draft,
        ...(details.merged ? { merged: true } : {}),
        ...(event.sentByBot ? { byBot: true } : {}),
        branch: event.branch,
      },
    },
    ...(nonEmpty(happening.occurrence)
      ? { occurrence: happening.occurrence }
      : {}),
  };
};

const correlationOf = (
  happening: ReportedHappening,
): Happened['correlationKeys'] => {
  const { pullRequest } = happening;

  return happening.to === 'its-review' && pullRequest
    ? {
        branch: null,
        marks: [{ kind: REVIEW_MARK, value: pullRequest.value }],
      }
    : {
        branch: happening.branch,
        marks: pullRequest
          ? [{ kind: PULL_REQUEST_MARK, value: pullRequest.value }]
          : [],
      };
};

const reported = (
  activity: ReportedActivity,
  correlationKeys: Happened['correlationKeys'],
  report: Report,
): Happened => {
  const raising = RAISED[activity];

  return {
    happening: raising.happening.value,
    summary: raising.summary,
    answers: raising.answers,
    state: 'raised',
    correlationKeys,
    facts: report.facts,
    message: report.message,
    ourOwn: report.ourOwn,
    opens: null,
    closedPullRequest: report.closedPullRequest,
    closedUnmerged: activity === 'closed-unmerged',
    ...(report.closedByBot === true ? { closedByBot: true } : {}),
    ...(report.closedAt ? { closedAt: report.closedAt } : {}),
    ...(nonEmpty(report.occurrence) ? { occurrence: report.occurrence } : {}),
  };
};

const happenedFrom = (
  event: PullRequestActivity,
  happening: PullRequestHappening,
): Happened | null => {
  if (happening.kind === 'review-request') {
    return event.details
      ? reviewRequested(event, happening, event.details)
      : null;
  }

  const { activity } = happening;

  return reported(activity, correlationOf(happening), {
    message:
      messageOf(
        event,
        happening.statesVerdict ? RAISED[activity].summary : null,
      ) ?? failedChecksOf(event),
    ourOwn: event.ignoredAsBot,
    closedPullRequest: closes(activity) ? (event.pullRequest ?? null) : null,
    closedByBot: closes(activity) && event.sentByBot,
    closedAt: closes(activity) ? event.closedAt : null,
    occurrence: happening.occurrence,
    facts: statedIn(event),
  });
};

const writtenIn = (
  happened: Happened,
  sent: Happened | null,
): Pick<Happened, 'written'> => {
  const written = {
    message: sent?.message?.body ?? null,
    description: sent?.opens?.description ?? null,
  };

  return written.message === (happened.message?.body ?? null) &&
    written.description === (happened.opens?.description ?? null)
    ? {}
    : { written };
};

const happenedIn = (
  event: PullRequestActivity,
  sent: PullRequestActivity,
): readonly Happened[] => {
  const facts = factsOf(event);
  // Whom the comment mentions decides what happened, so both are asked about the same comment.
  const asSent = PullRequestHappenings.of({
    ...factsOf(sent),
    comment: facts.comment,
  });

  return PullRequestHappenings.of(facts).flatMap((happening, at) => {
    const happened = happenedFrom(event, happening);

    return happened
      ? [
          {
            ...happened,
            ...writtenIn(happened, happenedFrom(sent, asSent[at])),
          },
        ]
      : [];
  });
};

const AGENT_ASKED = 'github.agent.asked';

// The page itself, as text from outside.
const surroundingsOf = (mention: GitHubComment): string =>
  [
    `${mention.on === 'issue' ? 'Issue' : 'Pull request'}: ${mention.title}\n${mention.url}`,
    mention.description,
  ]
    .filter(Boolean)
    .join('\n\n');

const askingOf = (
  mention: GitHubComment,
  role: AsksAgentPayload['role'],
): AsksAgentPayload => ({
  gitHubAccount: mention.accountId,
  marks: [{ kind: GITHUB_THREAD_MARK, value: mention.url, finds: true }],
  surroundings: surroundingsOf(mention),
  role,
  // A mention on a pull request that names nobody asks for a review.
  unnamed: mention.on === 'issue' ? 'oldest' : 'nobody',
  repository: mention.repository,
});

const agentAsked = (mention: GitHubComment): Happened => ({
  happening: AGENT_ASKED,
  summary: 'Somebody asked an agent on GitHub.',
  answers: false,
  state: 'raised',
  correlationKeys: {
    branch: null,
    marks: [{ kind: GITHUB_THREAD_MARK, value: mention.url }],
  },
  message: {
    body: mention.body,
    path: mention.path,
    from: mention.from,
    to: mention.to,
  },
  ourOwn: false,
  opens: null,
  asksAgent: askingOf(mention, 'asks'),
});

export class GitHubWebhookProvider
  implements WebhookProviderPort, GitHubHappeningsPort
{
  readonly key = 'github';

  readonly happenings: readonly HappeningDeclaration[] = [
    RAISED.merged,
    RAISED.commented,
    RAISED['changes-requested'],
    RAISED['checks-failed'],
    RAISED['closed-unmerged'],
    RAISED.conflicted,
    REVIEW_REQUEST_RAISED.opened,
    REVIEW_REQUEST_RAISED.mentioned,
    REVIEW_REQUEST_RAISED.labelled,
  ];

  constructor(
    private readonly github: GitHubWebhooksPort,
    private readonly markdown: ThreadedGitHubMarkdown,
    private readonly mentions: GitHubMentionsPort,
  ) {}

  async verifies(delivery: UnverifiedDelivery): Promise<boolean> {
    return this.github.verifies(delivery);
  }

  delivery(delivered: Delivered): string {
    return this.github.idOf(delivered);
  }

  routes(delivered: Delivered): Promise<WorkspaceId | null> {
    return this.github.workspaceOf(delivered);
  }

  async received(delivered: Delivered): Promise<void> {
    await this.github.receive(delivered);
  }

  async read(delivered: Delivered): Promise<WebhookReading> {
    const sent = await this.github.activityIn(delivered);
    const activity = await this.asMarkdown(sent);
    const happenings = activity.flatMap((each, at) =>
      happenedIn(each, sent[at]),
    );
    const mention = await this.mentions.mentionIn(delivered);

    return {
      happenings: mention
        ? [
            agentAsked(mention),
            ...happenings.map((each) => ({
              ...each,
              asksAgent: askingOf(mention, 'repeats'),
            })),
          ]
        : happenings,
      unread: 0,
      unanswered: [],
    };
  }

  // One delivery repeats a text, as for each label a pull request opened with, so each is converted once.
  private async asMarkdown(
    activity: readonly PullRequestActivity[],
  ): Promise<readonly PullRequestActivity[]> {
    const written = new Set(
      activity.flatMap((each) => [
        each.details?.body ?? '',
        each.reviewComment?.body ?? '',
      ]),
    );
    const read = new Map(
      await Promise.all(
        [...written].map(
          async (text) => [text, await this.markdown.read(text)] as const,
        ),
      ),
    );
    const readOf = (text: string): string => read.get(text) ?? text;

    return activity.map((each) => ({
      ...each,
      details: each.details && {
        ...each.details,
        body: each.details.body === null ? null : readOf(each.details.body),
      },
      reviewComment: each.reviewComment && {
        ...each.reviewComment,
        body: readOf(each.reviewComment.body),
      },
    }));
  }

  conflicted(conflict: ConflictedPullRequest): readonly Happened[] {
    return PullRequestHappenings.of({
      activity: 'conflicted',
      pullRequest: PullRequestUrl.of(conflict.pullRequest),
      branch: conflict.branch,
      labelled: false,
      openingLabel: null,
      described: false,
      body: null,
      comment: null,
      closedAt: null,
      suite: null,
    }).flatMap((happening) =>
      happening.kind === 'activity'
        ? [
            reported(happening.activity, correlationOf(happening), {
              message: conflictOf(conflict),
              facts: statedOf(conflict),
              ourOwn: false,
              closedPullRequest: null,
              occurrence: happening.occurrence,
            }),
          ]
        : [],
    );
  }

  // The failed checks that the webhook of the suite would have raised, had GitHub not been asked to run them again.
  rerunRefused(refused: RefusedRerun): readonly Happened[] {
    const message = failedChecksMessage({
      checks: refused.checks.map((name) => ({
        name,
        step: null,
        summary: null,
        log: null,
        tests: [],
        failures: [],
        tested: null,
        cause: 'infrastructure',
      })),
      conclusion: null,
      base: null,
      baseChecks: null,
    });

    return PullRequestHappenings.of({
      activity: 'checks-failed',
      pullRequest: PullRequestUrl.of(refused.pullRequest),
      branch: refused.branch,
      labelled: false,
      openingLabel: null,
      described: false,
      body: null,
      comment: null,
      closedAt: null,
      suite: null,
    }).flatMap((happening) =>
      happening.kind === 'activity'
        ? [
            reported(happening.activity, correlationOf(happening), {
              message: nonEmpty(message)
                ? { body: message, fromRepository: true }
                : null,
              facts: statedOf(refused),
              ourOwn: false,
              closedPullRequest: null,
              occurrence: happening.occurrence,
            }),
          ]
        : [],
    );
  }

  // The same happenings that the webhook of the close would have raised, placed by the pull request alone.
  reconciledClose(close: ReconciledClose): readonly Happened[] {
    return PullRequestHappenings.of({
      activity: close.merged ? 'merged' : 'closed-unmerged',
      pullRequest: PullRequestUrl.of(close.pullRequest),
      branch: null,
      labelled: false,
      openingLabel: null,
      described: false,
      body: null,
      comment: null,
      closedAt: close.closedAt,
      suite: null,
    }).flatMap((happening) =>
      happening.kind === 'activity'
        ? [
            reported(happening.activity, correlationOf(happening), {
              message: null,
              facts: statedOf({ pullRequest: close.pullRequest, branch: null }),
              ourOwn: false,
              closedPullRequest: close.pullRequest,
              closedAt: close.closedAt,
              occurrence: happening.occurrence,
            }),
          ]
        : [],
    );
  }
}
