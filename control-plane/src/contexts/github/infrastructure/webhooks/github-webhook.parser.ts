import { createHash } from 'node:crypto';

import type { GitHubComment } from '@github/application/dto/github-comment.dto';
import type {
  GitHubDelivery,
  UnverifiedGitHubDelivery,
} from '@github/application/dto/github-delivery.dto';
import type {
  CheckSuite,
  PullRequestActivity,
  PullRequestDetails,
  PullRequestReviewComment,
  PullRequestSpeaker,
} from '@github/application/dto/pull-request-activity.dto';
import type { GitHubCommentParserPort } from '@github/application/ports/github-comment-parser.port';
import type {
  ParsedDelivery,
  WebhookEvent,
  WebhookParserPort,
} from '@github/application/ports/webhook-parser.port';
import type {
  PullRequestSize,
  PullRequestSnapshot,
} from '@github/domain/aggregates/pull-request.aggregate';
import {
  failedSuiteConclusionOf,
  ignoredAsBot,
  labelledWithOpening,
} from '@github/domain/services/pull-request-activity-policy';
import { repositoryBranchOf } from '@github/domain/services/pull-request-branch';
import { AuthorAssociation } from '@github/domain/value-objects/author-association.vo';
import { mergeOf } from '@github/domain/value-objects/pull-request-merge.vo';
import {
  closedAtOf,
  type PullRequestState,
  pullRequestStateOf,
} from '@github/domain/value-objects/pull-request-state.vo';
import { PullRequestThread } from '@github/domain/value-objects/pull-request-thread.vo';
import type { RepositoryVisibility } from '@github/domain/value-objects/repository-visibility.vo';
import type { ReviewState } from '@github/domain/value-objects/review-state.vo';
import { stripByline } from '@github/infrastructure/github/byline';
import { pullRequestActivityOf } from '@github/infrastructure/webhooks/pull-request-activity.translation';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

interface Payload {
  readonly action?: unknown;
  readonly ref?: unknown;
  readonly deleted?: unknown;
  readonly label?: { readonly name?: unknown };
  readonly installation?: { readonly id?: unknown };
  readonly pull_request?: Pull;
  readonly issue?: DetailsPayload & {
    readonly html_url?: unknown;
    readonly pull_request?: {
      readonly html_url?: unknown;
      readonly merged_at?: unknown;
    };
  };
  readonly comment?: CommentPayload & ReviewComment;
  readonly review?: CommentPayload & {
    readonly id?: unknown;
    readonly state?: unknown;
    readonly submitted_at?: unknown;
  };
  readonly thread?: {
    readonly node_id?: unknown;
    readonly comments?: readonly {
      readonly id?: unknown;
      readonly user?: { readonly login?: unknown; readonly type?: unknown };
    }[];
  };
  readonly check_suite?: {
    readonly id?: unknown;
    readonly conclusion?: unknown;
    readonly head_branch?: unknown;
    readonly head_sha?: unknown;
    readonly updated_at?: unknown;
    readonly app?: { readonly name?: unknown };
    readonly pull_requests?: readonly CheckSuitePull[];
  };
  readonly sender?: { readonly type?: unknown; readonly login?: unknown };
  readonly repository?: {
    readonly private?: unknown;
    readonly id?: unknown;
    readonly full_name?: unknown;
    readonly html_url?: unknown;
    readonly default_branch?: unknown;
  };
}

// GitHub lists a check suite's pull requests by API url and number only, with
// no html_url, so the pull request's address is built from the repository's.
interface CheckSuitePull {
  readonly number?: unknown;
  readonly head?: { readonly repo?: { readonly id?: unknown } | null };
  readonly base?: {
    readonly ref?: unknown;
    readonly repo?: { readonly id?: unknown };
  };
}

interface DetailsPayload {
  readonly title?: unknown;
  readonly body?: unknown;
  readonly draft?: unknown;
  readonly user?: { readonly login?: unknown; readonly type?: unknown };
  readonly author_association?: unknown;
}

interface Pull extends DetailsPayload {
  readonly id?: unknown;
  readonly number?: unknown;
  readonly state?: unknown;
  readonly merged?: unknown;
  readonly merged_at?: unknown;
  readonly merge_commit_sha?: unknown;
  readonly created_at?: unknown;
  readonly updated_at?: unknown;
  readonly closed_at?: unknown;
  readonly html_url?: unknown;
  readonly additions?: unknown;
  readonly deletions?: unknown;
  readonly changed_files?: unknown;
  readonly head?: {
    readonly ref?: unknown;
    readonly sha?: unknown;
    readonly repo?: { readonly id?: unknown } | null;
  };
  readonly base?: {
    readonly ref?: unknown;
    readonly sha?: unknown;
    readonly repo?: { readonly id?: unknown; readonly full_name?: unknown };
  };
  readonly labels?: readonly { readonly name?: unknown }[];
}

export type PullRequestPayload = Pull;

interface CommentPayload {
  readonly author_association?: unknown;
  readonly node_id?: unknown;
  readonly body?: unknown;
  readonly user?: {
    readonly id?: unknown;
    readonly type?: unknown;
    readonly login?: unknown;
  };
  readonly path?: unknown;
  readonly line?: unknown;
  readonly original_line?: unknown;
  readonly start_line?: unknown;
  readonly original_start_line?: unknown;
  readonly subject_type?: unknown;
  readonly commit_id?: unknown;
  readonly updated_at?: unknown;
}

interface ReviewComment {
  readonly id?: unknown;
  readonly html_url?: unknown;
  readonly side?: unknown;
  readonly in_reply_to_id?: unknown;
  readonly created_at?: unknown;
}

const REVIEW_COMMENT_ACTIONS = ['created', 'edited', 'deleted'] as const;

const THREAD_ACTIONS: ReadonlyMap<unknown, boolean> = new Map([
  ['resolved', true],
  ['unresolved', false],
]);

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value : null;

const at = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) ? value : null;

const named = (value: unknown): string | null =>
  (typeof value === 'number' || typeof value === 'string') &&
  /^\d+$/.test(String(value).trim())
    ? String(value).trim()
    : null;

const COMMIT = /^[0-9a-f]{40}$/;

const commit = (value: unknown): string | null => {
  const sha = typeof value === 'string' ? value.trim().toLowerCase() : '';

  return COMMIT.test(sha) ? sha : null;
};

const writtenAt = (value: unknown): Date | null => {
  const written = typeof value === 'string' ? new Date(value) : null;

  return written && !Number.isNaN(written.getTime()) ? written : null;
};

const headed = (
  delivery: UnverifiedGitHubDelivery,
  name: string,
): string | undefined => {
  const value = delivery.headers[name];

  return Array.isArray(value) ? value[0] : value;
};

const linesOf = (
  comment: CommentPayload,
): Pick<PullRequestReviewComment, 'from' | 'to'> =>
  comment.subject_type === 'file'
    ? { from: null, to: null }
    : {
        from:
          at(comment.start_line) ??
          at(comment.line) ??
          at(comment.original_line),
        to:
          at(comment.start_line) !== null
            ? (at(comment.line) ?? at(comment.original_line))
            : null,
      };

const reviewCommentOf = (
  comment: CommentPayload | undefined,
): PullRequestReviewComment | null =>
  comment !== undefined &&
  (text(comment.body) !== null || text(comment.path) !== null)
    ? {
        body: text(comment.body)?.trim() ?? '',
        path: text(comment.path)?.trim() ?? null,
        ...linesOf(comment),
        id: text(comment.node_id),
      }
    : null;

const speakerOf = (payload: Payload): PullRequestSpeaker | null => {
  const spoken = payload.comment ?? payload.review;

  return spoken
    ? {
        login: text(spoken.user?.login),
        outside: AuthorAssociation.of(text(spoken.author_association))
          .isOutside,
        repositoryIsPrivate: payload.repository?.private === true,
      }
    : null;
};

const branchOf = (pull: Pull | undefined): string | null =>
  repositoryBranchOf(
    {
      ref: text(pull?.head?.ref),
      repository: pull?.head?.repo && at(pull.head.repo.id),
    },
    at(pull?.base?.repo?.id),
  );

const mergedIn = (payload: Payload): boolean =>
  payload.pull_request?.merged === true ||
  nonEmpty(text(payload.pull_request?.merged_at)) ||
  nonEmpty(text(payload.issue?.pull_request?.merged_at));

const detailsOf = (
  pull: DetailsPayload | undefined,
  merged: boolean,
): PullRequestDetails | null => {
  const title = text(pull?.title);

  return pull && nonEmpty(title)
    ? {
        title: title.trim(),
        body: text(pull.body)?.trim() ?? null,
        author: text(pull.user?.login),
        authorAssociation: text(pull.author_association),
        draft: pull.draft === true,
        merged,
      }
    : null;
};

const sentByBot = (payload: Payload): boolean =>
  payload.sender?.type === 'Bot' ||
  payload.comment?.user?.type === 'Bot' ||
  payload.review?.user?.type === 'Bot';

const checkSuitePullOf = (payload: Payload): CheckSuitePull | null => {
  const repositoryId = at(payload.repository?.id);

  return repositoryId === null
    ? null
    : ((payload.check_suite?.pull_requests ?? []).find(
        (each) => at(each.base?.repo?.id) === repositoryId,
      ) ?? null);
};

const checkSuiteBranchOf = (payload: Payload): string | null => {
  const head = checkSuitePullOf(payload)?.head;

  return repositoryBranchOf(
    {
      ref: text(payload.check_suite?.head_branch),
      repository: head?.repo && at(head.repo.id),
    },
    at(payload.repository?.id),
  );
};

// GitHub names no time of completion: a completed suite last changed as it completed.
const suiteCompletedAt = (payload: Payload): Date | null =>
  writtenAt(payload.check_suite?.updated_at);

const checkSuiteOf = (payload: Payload): CheckSuite | null => {
  const id = at(payload.check_suite?.id);
  const repository = text(payload.repository?.full_name);
  const base = text(checkSuitePullOf(payload)?.base?.ref);

  return id !== null && repository !== null && repository !== ''
    ? {
        id,
        repository,
        base: nonEmpty(base) ? base : null,
        head: commit(payload.check_suite?.head_sha),
        conclusion: failedSuiteConclusionOf(
          text(payload.check_suite?.conclusion),
        ),
        completedAt: suiteCompletedAt(payload),
      }
    : null;
};

const checkSuitePullRequestOf = (payload: Payload): string | null => {
  const home = text(payload.repository?.html_url)?.replace(/\/+$/, '');
  const pull = checkSuitePullOf(payload);
  const number = at(pull?.number);

  return nonEmpty(home) && number !== null ? `${home}/pull/${number}` : null;
};

const checkSuiteCompleted = (payload: Payload): WebhookEvent[] => {
  const suite = payload.check_suite;
  const id = at(suite?.id);
  const pullRequest = checkSuitePullRequestOf(payload);
  const head = commit(suite?.head_sha);
  const completedAt = suiteCompletedAt(payload);

  if (
    payload.action !== 'completed' ||
    id === null ||
    !nonEmpty(pullRequest) ||
    !nonEmpty(head) ||
    !completedAt
  ) {
    return [];
  }

  return [
    {
      kind: 'check-suite-completed',
      pullRequest,
      suite: {
        id,
        head,
        app: text(suite?.app?.name),
        conclusion: text(suite?.conclusion),
        completedAt,
      },
    },
  ];
};

const labelsOnOpening = (
  payload: Payload,
  opening: PullRequestActivity,
): PullRequestActivity[] =>
  opening.activity === 'opened'
    ? (payload.pull_request?.labels ?? []).flatMap((each) => {
        const label = text(each.name)?.trim();

        return nonEmpty(label)
          ? [
              {
                ...opening,
                activity: 'labelled' as const,
                label,
                labelledWithOpening: payload.action === 'opened',
                ignoredAsBot: ignoredAsBot('labelled', opening.sentByBot),
              },
            ]
          : [];
      })
    : [];

const pullRequestActivity = (
  event: string | undefined,
  payload: Payload,
): WebhookEvent[] => {
  const activity = pullRequestActivityOf({
    event: event ?? null,
    action: text(payload.action),
    merged: payload.pull_request?.merged === true,
    reviewState: text(payload.review?.state),
    checkConclusion: text(payload.check_suite?.conclusion),
    issueIsPullRequest: Boolean(payload.issue?.pull_request),
  });

  if (!activity) {
    return [];
  }

  const read: PullRequestActivity = {
    activity,
    branch: branchOf(payload.pull_request) ?? checkSuiteBranchOf(payload),
    pullRequest:
      text(payload.pull_request?.html_url) ??
      text(payload.issue?.pull_request?.html_url) ??
      checkSuitePullRequestOf(payload),
    label:
      activity === 'labelled'
        ? (text(payload.label?.name)?.trim() ?? null)
        : null,
    labelledWithOpening:
      activity === 'labelled' &&
      labelledWithOpening(
        writtenAt(payload.pull_request?.created_at),
        writtenAt(payload.pull_request?.updated_at),
      ),
    details:
      detailsOf(payload.pull_request, mergedIn(payload)) ??
      detailsOf(payload.issue, mergedIn(payload)),
    reviewComment:
      reviewCommentOf(payload.comment) ?? reviewCommentOf(payload.review),
    speaker: speakerOf(payload),
    ignoredAsBot: ignoredAsBot(activity, sentByBot(payload)),
    sentByBot: sentByBot(payload),
    checkSuite: checkSuiteOf(payload),
    failedChecks: [],
    baseChecks: null,
    closedAt:
      activity === 'merged' || activity === 'closed-unmerged'
        ? closedAtOf(activity === 'merged' ? 'merged' : 'closed', {
            mergedAt: writtenAt(payload.pull_request?.merged_at),
            closedAt: writtenAt(payload.pull_request?.closed_at),
          })
        : null,
  };

  return [read, ...labelsOnOpening(payload, read)].map(
    (each): WebhookEvent => ({
      kind: 'pull-request-activity',
      activity: each,
    }),
  );
};

const counted = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : null;

const sizeOf = (pull: Pull): PullRequestSize | null => {
  const additions = counted(pull.additions);
  const deletions = counted(pull.deletions);
  const changedFiles = counted(pull.changed_files);

  return additions !== null && deletions !== null && changedFiles !== null
    ? { additions, deletions, changedFiles }
    : null;
};

const stateOf = (pull: Pull): PullRequestState =>
  pullRequestStateOf({
    state: text(pull.state),
    merged: pull.merged === true,
    mergedAt: text(pull.merged_at),
  });

const snapshotIn = (
  pull: Pull | undefined,
  repositoryName: unknown,
  action: unknown,
): PullRequestSnapshot | null => {
  const html = text(pull?.html_url);
  const fullName = text(repositoryName);
  const number = at(pull?.number);
  const title = text(pull?.title);
  const openedAt = writtenAt(pull?.created_at);

  if (
    !pull ||
    !nonEmpty(html) ||
    !nonEmpty(fullName) ||
    number === null ||
    number === 0 ||
    !nonEmpty(title) ||
    !openedAt
  ) {
    return null;
  }

  try {
    const url = PullRequestUrl.of(html);
    const repository = Repository.of(fullName);
    const state = stateOf(pull);

    if (
      url.number !== number ||
      url.repository?.value.toLowerCase() !== repository.value.toLowerCase()
    ) {
      return null;
    }

    return {
      url,
      repository,
      number,
      title: title.trim(),
      body: text(pull.body),
      author: text(pull.user?.login),
      authorIsBot: pull.user?.type === 'Bot',
      branch: branchOf(pull),
      base: text(pull.base?.ref),
      size: sizeOf(pull),
      openedAt,
      draft: pull.draft === true,
      markedReadyAt:
        action === 'ready_for_review' ? writtenAt(pull.updated_at) : null,
      markedDraftAt:
        action === 'converted_to_draft' ? writtenAt(pull.updated_at) : null,
      state,
      closedAt: closedAtOf(state, {
        mergedAt: writtenAt(pull.merged_at),
        closedAt: writtenAt(pull.closed_at),
      }),
      updatedAt: writtenAt(pull.updated_at),
      gitHubId: at(pull.id),
      mergeCommit: text(pull.merge_commit_sha),
    };
  } catch {
    return null;
  }
};

const snapshotOf = (payload: Payload): PullRequestSnapshot | null =>
  snapshotIn(
    payload.pull_request,
    payload.repository?.full_name,
    payload.action,
  );

// GitHub's REST answer for a pull request has the shape of a webhook's, so a pull request read by asking is taken in like one that arrived.
export const pullRequestSnapshotOf = (
  pull: PullRequestPayload,
): PullRequestSnapshot | null =>
  snapshotIn(pull, pull.base?.repo?.full_name, null);

const pullRequestSnapshot = (payload: Payload): WebhookEvent[] => {
  const snapshot = snapshotOf(payload);

  return snapshot ? [{ kind: 'pull-request', snapshot }] : [];
};

const reviewComment = (payload: Payload): WebhookEvent[] => {
  const comment = payload.comment;
  const action = REVIEW_COMMENT_ACTIONS.find((each) => each === payload.action);
  const pullRequest = text(payload.pull_request?.html_url);
  const id = at(comment?.id);
  const url = text(comment?.html_url);
  const path = text(comment?.path);

  if (
    !comment ||
    !action ||
    !nonEmpty(pullRequest) ||
    id === null ||
    id === 0 ||
    !nonEmpty(url) ||
    !nonEmpty(path)
  ) {
    return [];
  }

  return [
    {
      kind: 'review-comment',
      action,
      pullRequest,
      comment: {
        id,
        url,
        path,
        ...(comment.subject_type === 'file'
          ? { subject: 'file' as const }
          : {
              subject: 'line' as const,
              side:
                comment.side === 'LEFT' ? ('old' as const) : ('new' as const),
              line: at(comment.line) ?? at(comment.original_line),
              startLine:
                at(comment.start_line) ?? at(comment.original_start_line),
            }),
        body:
          typeof comment.body !== 'string'
            ? ''
            : comment.user?.type === 'Bot'
              ? stripByline(comment.body)
              : comment.body,
        inReplyToId: at(comment.in_reply_to_id),
        login: text(comment.user?.login),
        outside: AuthorAssociation.of(text(comment.author_association))
          .isOutside,
        byBot: comment.user?.type === 'Bot',
        writtenAt: writtenAt(comment.created_at),
        updatedAt: writtenAt(comment.updated_at),
        commitId: text(comment.commit_id),
      },
      snapshot: snapshotOf(payload),
    },
  ];
};

const conversationComment = (payload: Payload): WebhookEvent[] => {
  const comment = payload.comment;
  const action = REVIEW_COMMENT_ACTIONS.find((each) => each === payload.action);
  const pullRequest = text(payload.issue?.pull_request?.html_url);
  const id = at(comment?.id);

  if (
    !comment ||
    !action ||
    !nonEmpty(pullRequest) ||
    id === null ||
    id === 0
  ) {
    return [];
  }

  return [
    {
      kind: 'conversation-comment',
      action,
      pullRequest,
      comment: {
        id,
        login: text(comment.user?.login),
        byBot: comment.user?.type === 'Bot',
      },
    },
  ];
};

const reviewThread = (payload: Payload): WebhookEvent[] => {
  const pullRequest = text(payload.pull_request?.html_url);
  const resolved = THREAD_ACTIONS.get(payload.action);
  const id = text(payload.thread?.node_id);
  const firstComment = payload.thread?.comments?.[0];

  if (
    !nonEmpty(pullRequest) ||
    resolved === undefined ||
    id === null ||
    id === ''
  ) {
    return [];
  }

  return [
    {
      kind: 'review-thread',
      pullRequest,
      thread: PullRequestThread.of({
        id,
        firstCommentId: at(firstComment?.id),
        login: text(firstComment?.user?.login),
        byBot: firstComment?.user?.type === 'Bot',
        resolved,
      }),
      snapshot: snapshotOf(payload),
    },
  ];
};

const pullRequestClosed = (payload: Payload): WebhookEvent[] => {
  const pull = payload.pull_request;
  const pullRequest = text(pull?.html_url);
  const repository = text(payload.repository?.full_name);

  if (
    payload.action !== 'closed' ||
    !pull ||
    !nonEmpty(pullRequest) ||
    !nonEmpty(repository)
  ) {
    return [];
  }

  const merge = mergeOf(pull.merged === true, text(pull.merge_commit_sha));

  if (merge.outcome === 'unproven') {
    return [];
  }

  return [
    {
      kind: 'pull-request-closed',
      pullRequest,
      repository,
      gitHubId: at(pull.id),
      merge: merge.outcome === 'merged' ? merge.merge : null,
      closedAt: writtenAt(pull.closed_at),
      snapshot: snapshotOf(payload),
    },
  ];
};

const pullRequestReopened = (payload: Payload): WebhookEvent[] => {
  const pull = payload.pull_request;
  const pullRequest = text(pull?.html_url);
  const repository = text(payload.repository?.full_name);

  if (
    payload.action !== 'reopened' ||
    !pull ||
    !nonEmpty(pullRequest) ||
    !nonEmpty(repository)
  ) {
    return [];
  }

  return [
    {
      kind: 'pull-request-reopened',
      pullRequest,
      repository,
      gitHubId: at(pull.id),
      reopenedAt: writtenAt(pull.updated_at),
      snapshot: snapshotOf(payload),
    },
  ];
};

const pullRequestPushed = (payload: Payload): WebhookEvent[] => {
  const pull = payload.pull_request;
  const pullRequest = text(pull?.html_url);
  const repository = text(payload.repository?.full_name);
  const head = commit(pull?.head?.sha);
  const baseTip = commit(pull?.base?.sha);
  const pushedAt = writtenAt(pull?.updated_at);

  if (
    payload.action !== 'synchronize' ||
    !nonEmpty(pullRequest) ||
    !nonEmpty(repository) ||
    !nonEmpty(head) ||
    !nonEmpty(baseTip) ||
    !pushedAt
  ) {
    return [];
  }

  return [
    {
      kind: 'pull-request-pushed',
      pullRequest,
      repository,
      head,
      baseTip,
      pushedBy: text(payload.sender?.login),
      byBot: payload.sender?.type === 'Bot',
      pushedAt,
      snapshot: snapshotOf(payload),
    },
  ];
};

const REVIEW_STATES: ReadonlyMap<string, ReviewState> = new Map([
  ['approved', 'approved'],
  ['changes_requested', 'changes-requested'],
  ['commented', 'commented'],
]);

const reviewStateOf = (state: unknown): ReviewState | null =>
  typeof state === 'string'
    ? (REVIEW_STATES.get(state.toLowerCase()) ?? null)
    : null;

const pullRequestReviewed = (payload: Payload): WebhookEvent[] => {
  const review = payload.review;
  const pullRequest = text(payload.pull_request?.html_url);
  const state = reviewStateOf(review?.state);

  if (
    payload.action !== 'submitted' ||
    !review ||
    !nonEmpty(pullRequest) ||
    !state
  ) {
    return [];
  }

  return [
    {
      kind: 'pull-request-reviewed',
      pullRequest,
      id: at(review.id),
      snapshot: snapshotOf(payload),
      state,
      body: typeof review.body === 'string' ? review.body : '',
      login: text(review.user?.login),
      byBot: review.user?.type === 'Bot',
      outside: AuthorAssociation.of(text(review.author_association)).isOutside,
      submittedAt: writtenAt(review.submitted_at),
      commitId: text(review.commit_id),
    },
  ];
};

const reviewDismissed = (payload: Payload): WebhookEvent[] => {
  const pullRequest = text(payload.pull_request?.html_url);
  const id = at(payload.review?.id);

  if (payload.action !== 'dismissed' || !nonEmpty(pullRequest) || id === null) {
    return [];
  }

  return [
    {
      kind: 'pull-request-review-dismissed',
      pullRequest,
      id,
      snapshot: snapshotOf(payload),
    },
  ];
};

const VISIBILITY_ACTIONS: ReadonlyMap<unknown, RepositoryVisibility> = new Map([
  ['publicized', 'public'],
  ['privatized', 'private'],
]);

const repositoryVisibility = (payload: Payload): WebhookEvent[] => {
  const visibility = VISIBILITY_ACTIONS.get(payload.action);
  const repository = text(payload.repository?.full_name);

  return visibility && nonEmpty(repository)
    ? [{ kind: 'repository-visibility', repository, visibility }]
    : [];
};

const HEADS = 'refs/heads/';

// A push to any branch: it may be the base of a pull request, a stacked one's too.
const branchPushed = (payload: Payload): WebhookEvent[] => {
  const repository = text(payload.repository?.full_name);
  const ref = text(payload.ref);
  const defaultBranch = text(payload.repository?.default_branch);

  return nonEmpty(repository) &&
    nonEmpty(ref) &&
    ref.startsWith(HEADS) &&
    ref.length > HEADS.length &&
    payload.deleted !== true
    ? [
        {
          kind: 'branch-pushed',
          repository,
          branch: ref.slice(HEADS.length),
          defaultBranch,
        },
      ]
    : [];
};

const eventsIn = (
  event: string | undefined,
  payload: Payload,
): WebhookEvent[] => {
  if (event === 'installation') {
    return payload.action === 'deleted'
      ? [{ kind: 'installation-removed' }]
      : [];
  }

  return [
    ...(event === 'repository' ? repositoryVisibility(payload) : []),
    ...(event === 'pull_request_review_comment' ? reviewComment(payload) : []),
    ...(event === 'issue_comment' ? conversationComment(payload) : []),
    ...(event === 'pull_request_review_thread' ? reviewThread(payload) : []),
    // The close or reopen goes first, so that it, and not the snapshot after it, announces the change.
    ...(event === 'pull_request' ? pullRequestClosed(payload) : []),
    ...(event === 'pull_request' ? pullRequestReopened(payload) : []),
    ...(event === 'pull_request' ? pullRequestSnapshot(payload) : []),
    ...(event === 'pull_request' ? pullRequestPushed(payload) : []),
    ...(event === 'pull_request_review' ? pullRequestReviewed(payload) : []),
    ...(event === 'pull_request_review' ? reviewDismissed(payload) : []),
    ...(event === 'push' ? branchPushed(payload) : []),
    ...(event === 'check_suite' ? checkSuiteCompleted(payload) : []),
    ...pullRequestActivity(event, payload),
  ];
};

// The words that somebody just wrote. An edited text was read before.
const spokenIn = (
  event: string | undefined,
  payload: Payload,
): CommentPayload | null => {
  if (event === 'issue_comment' || event === 'pull_request_review_comment') {
    return payload.action === 'created' ? (payload.comment ?? null) : null;
  }

  if (event === 'pull_request_review') {
    return payload.action === 'submitted' ? (payload.review ?? null) : null;
  }

  return event === 'issues' && payload.action === 'opened'
    ? (payload.issue ?? null)
    : null;
};

const commentOf = (
  event: string | undefined,
  payload: Payload,
): GitHubComment | null => {
  const spoken = spokenIn(event, payload);
  const pullRequest =
    text(payload.pull_request?.html_url) ??
    text(payload.issue?.pull_request?.html_url);
  const url = pullRequest ?? text(payload.issue?.html_url);
  const subject = payload.pull_request ?? payload.issue;
  const repository = text(payload.repository?.full_name);
  const body = text(spoken?.body);
  const title = text(subject?.title);

  if (
    !spoken ||
    !nonEmpty(url) ||
    !nonEmpty(repository) ||
    !nonEmpty(body) ||
    !nonEmpty(title)
  ) {
    return null;
  }

  return {
    on: pullRequest === null ? 'issue' : 'pull-request',
    url,
    repository,
    title: title.trim(),
    description: event === 'issues' ? null : text(subject?.body),
    body,
    path: text(spoken.path),
    ...linesOf(spoken),
    accountId: named(spoken.user?.id),
    byBot: spoken.user?.type === 'Bot' || payload.sender?.type === 'Bot',
  };
};

export class GitHubWebhookParser
  implements WebhookParserPort, GitHubCommentParserPort
{
  commentIn(delivery: GitHubDelivery): GitHubComment | null {
    return commentOf(
      headed(delivery, 'x-github-event'),
      (delivery.body ?? {}) as Payload,
    );
  }

  idOf(delivery: GitHubDelivery): string {
    return (
      headed(delivery, 'x-github-delivery') ??
      createHash('sha256')
        .update(delivery.raw ?? Buffer.from(''))
        .digest('hex')
    );
  }

  signatureOf(delivery: UnverifiedGitHubDelivery): string | undefined {
    return headed(delivery, 'x-hub-signature-256');
  }

  parse(delivery: GitHubDelivery): ParsedDelivery {
    const payload = (delivery.body ?? {}) as Payload;

    return {
      installation: named(payload.installation?.id),
      events: eventsIn(headed(delivery, 'x-github-event'), payload),
    };
  }
}
