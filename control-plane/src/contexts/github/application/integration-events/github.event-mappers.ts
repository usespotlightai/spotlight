import type { ChecksRerunRefused } from '@github/domain/events/checks-rerun-refused.event';
import type { PullRequestClosed } from '@github/domain/events/pull-request-closed.event';
import type { PullRequestConflicted } from '@github/domain/events/pull-request-conflicted.event';
import type { PullRequestPurged } from '@github/domain/events/pull-request-purged.event';
import type { PullRequestPushed } from '@github/domain/events/pull-request-pushed.event';
import type { PullRequestReopened } from '@github/domain/events/pull-request-reopened.event';
import type { PullRequestReviewDismissed } from '@github/domain/events/pull-request-review-dismissed.event';
import type { PullRequestReviewSubmitted } from '@github/domain/events/pull-request-review-submitted.event';
import type { PullRequestUpdated } from '@github/domain/events/pull-request-updated.event';
import type { ReviewCommentReceived } from '@github/domain/events/review-comment-received.event';
import type { WorkspaceConnected } from '@github/domain/events/workspace-connected.event';
import {
  CHECKS_RERUN_REFUSED,
  type ChecksRerunRefusedIntegrationEvent,
} from '@shared-kernel/application/integration-events/checks-rerun-refused.integration-event';
import {
  PULL_REQUEST_CLOSED,
  type PullRequestClosedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-closed.integration-event';
import {
  PULL_REQUEST_CONFLICTED,
  type PullRequestConflictedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-conflicted.integration-event';
import {
  PULL_REQUEST_PURGED,
  type PullRequestPurgedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-purged.integration-event';
import {
  PULL_REQUEST_PUSHED,
  type PullRequestPushedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-pushed.integration-event';
import {
  PULL_REQUEST_REOPENED,
  type PullRequestReopenedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-reopened.integration-event';
import {
  PULL_REQUEST_UPDATED,
  type PullRequestUpdatedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-updated.integration-event';
import {
  REVIEW_COMMENT_RECEIVED,
  type ReviewCommentReceivedIntegrationEvent,
} from '@shared-kernel/application/integration-events/review-comment-received.integration-event';
import {
  REVIEW_DISMISSED,
  type ReviewDismissedIntegrationEvent,
} from '@shared-kernel/application/integration-events/review-dismissed.integration-event';
import {
  REVIEW_SUBMITTED,
  type ReviewSubmittedIntegrationEvent,
} from '@shared-kernel/application/integration-events/review-submitted.integration-event';
import {
  WORKSPACE_CONNECTED,
  type WorkspaceConnectedIntegrationEvent,
} from '@shared-kernel/application/integration-events/workspace-connected.integration-event';
import { mapping } from '@shared-kernel/application/ports/integration-event-mapper.port';

export const GITHUB_EVENT_MAPPERS = [
  mapping<WorkspaceConnected>(
    'workspace.connected',
    (event): WorkspaceConnectedIntegrationEvent => ({
      kind: WORKSPACE_CONNECTED,
      workspaceId: event.workspaceId.value,
    }),
  ),
  mapping<ReviewCommentReceived>(
    'pull-request.review-comment-received',
    ({
      workspaceId,
      action,
      pullRequest,
      comment,
    }): ReviewCommentReceivedIntegrationEvent => ({
      kind: REVIEW_COMMENT_RECEIVED,
      workspaceId: workspaceId.value,
      action,
      pullRequest: pullRequest.value,
      commentId: comment.id,
      url: comment.url,
      path: comment.path,
      ...(comment.subject === 'file'
        ? { subject: 'file' as const }
        : {
            subject: 'line' as const,
            side: comment.side,
            line: comment.line,
            startLine: comment.startLine,
          }),
      body: comment.body,
      inReplyToId: comment.inReplyToId,
      login: comment.login,
      byBot: comment.byBot,
      outside: comment.outside,
      writtenAt: comment.writtenAt?.toISOString() ?? null,
      updatedAt: comment.updatedAt?.toISOString() ?? null,
      commitId: comment.commitId,
    }),
  ),
  mapping<PullRequestReviewSubmitted>(
    'pull-request.review-submitted',
    ({
      workspaceId,
      pullRequest,
      review,
    }): ReviewSubmittedIntegrationEvent => ({
      kind: REVIEW_SUBMITTED,
      workspaceId: workspaceId.value,
      pullRequest: pullRequest.value,
      reviewId: review.id,
      state: review.state,
      body: review.body,
      login: review.login,
      byBot: review.byBot,
      outside: review.outside,
      submittedAt: review.submittedAt?.toISOString() ?? null,
      commitId: review.commitId,
    }),
  ),
  mapping<PullRequestReviewDismissed>(
    'pull-request.review-dismissed',
    (event): ReviewDismissedIntegrationEvent => ({
      kind: REVIEW_DISMISSED,
      workspaceId: event.workspaceId.value,
      pullRequest: event.pullRequest.value,
      reviewId: event.reviewId,
    }),
  ),
  mapping<PullRequestClosed>(
    'pull-request.closed',
    (event): PullRequestClosedIntegrationEvent => ({
      kind: PULL_REQUEST_CLOSED,
      workspaceId: event.workspaceId.value,
      pullRequest: event.pullRequest.value,
      repository: event.repository.value,
      gitHubId: event.gitHubId,
      closedAt: event.closedAt?.toISOString() ?? null,
      stateAt: event.stateAt.toISOString(),
      ...(event.reconciled ? { reconciled: true } : {}),
      ...(event.merge
        ? { merged: true, mergeCommit: event.merge.commit }
        : { merged: false, mergeCommit: null }),
    }),
  ),
  mapping<PullRequestReopened>(
    'pull-request.reopened',
    (event): PullRequestReopenedIntegrationEvent => ({
      kind: PULL_REQUEST_REOPENED,
      workspaceId: event.workspaceId.value,
      pullRequest: event.pullRequest.value,
      repository: event.repository.value,
      gitHubId: event.gitHubId,
      reopenedAt: event.reopenedAt?.toISOString() ?? null,
      stateAt: event.stateAt.toISOString(),
    }),
  ),
  mapping<PullRequestConflicted>(
    'pull-request.conflicted',
    (event): PullRequestConflictedIntegrationEvent => ({
      kind: PULL_REQUEST_CONFLICTED,
      workspaceId: event.workspaceId.value,
      pullRequest: event.pullRequest.value,
      repository: event.repository.value,
      branch: event.branch,
      base: event.base,
      baseMoved: event.baseMoved,
      at: event.at.toISOString(),
    }),
  ),
  mapping<ChecksRerunRefused>(
    'pull-request.checks-rerun-refused',
    (event): ChecksRerunRefusedIntegrationEvent => ({
      kind: CHECKS_RERUN_REFUSED,
      workspaceId: event.workspaceId.value,
      pullRequest: event.pullRequest.value,
      repository: event.repository.value,
      branch: event.branch,
      checks: [...event.checks],
    }),
  ),
  mapping<PullRequestPushed>(
    'pull-request.pushed',
    (event): PullRequestPushedIntegrationEvent => ({
      kind: PULL_REQUEST_PUSHED,
      workspaceId: event.workspaceId.value,
      pullRequest: event.pullRequest.value,
      repository: event.repository.value,
      head: event.head,
      baseTip: event.baseTip,
      pushedBy: event.pushedBy,
      byBot: event.byBot,
      pushedAt: event.pushedAt.toISOString(),
    }),
  ),
  mapping<PullRequestUpdated>(
    'pull-request.updated',
    ({ workspaceId, updated }): PullRequestUpdatedIntegrationEvent => ({
      kind: PULL_REQUEST_UPDATED,
      workspaceId: workspaceId.value,
      pullRequest: updated.pullRequest.value,
      repository: updated.repository.value,
      number: updated.number,
      title: updated.title,
      author: updated.author,
      authorIsBot: updated.authorIsBot,
      branch: updated.branch,
      additions: updated.additions,
      deletions: updated.deletions,
      changedFiles: updated.changedFiles,
      openedAt: updated.openedAt.toISOString(),
      state: updated.state,
      closedAt: updated.closedAt?.toISOString() ?? null,
      updatedAt: updated.updatedAt.toISOString(),
      readyForReviewAt: updated.readyForReviewAt?.toISOString() ?? null,
      draftPeriods: updated.draftPeriods.map((each) => ({
        from: each.from.toISOString(),
        to: each.to?.toISOString() ?? null,
      })),
      reviews: updated.reviews.map((each) => ({
        id: each.id,
        state: each.state,
        login: each.login,
        byBot: each.byBot,
        submittedAt: each.at?.toISOString() ?? null,
        dismissed: updated.dismissedReviews.includes(each.id),
      })),
      reviewComments: updated.reviewComments,
      botComments: updated.botComments.map((each) => ({
        id: each.id,
        on: each.on,
        login: each.login,
        opensThread: each.opensThread,
        deleted: each.deleted,
      })),
      threads: updated.threads.map((each) => ({
        id: each.id,
        firstCommentId: each.firstCommentId,
        login: each.login,
        byBot: each.byBot,
        resolved: each.resolved,
      })),
      isRevert: updated.isRevert,
      revertedBy: updated.revertedBy?.value ?? null,
      revertedBecause: updated.revertedBecause,
      version: updated.version,
    }),
  ),
  mapping<PullRequestPurged>(
    'pull-request.purged',
    (event): PullRequestPurgedIntegrationEvent => ({
      kind: PULL_REQUEST_PURGED,
      workspaceId: event.workspaceId.value,
      pullRequest: event.pullRequest.value,
      updatedAt: event.updatedAt.toISOString(),
    }),
  ),
] as const;
