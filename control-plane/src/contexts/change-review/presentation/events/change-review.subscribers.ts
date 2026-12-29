import type { ChangeStackReactions } from '@change-review/application/events/handlers/change-stack-reactions.handler';
import type { DecisionReactions } from '@change-review/application/events/handlers/decision-reactions.handler';
import type { ReviewReactions } from '@change-review/application/events/handlers/review-reactions.handler';
import type { StackCheckReactions } from '@change-review/application/events/handlers/stack-check-reactions.handler';
import type { TaskDeletionReactions } from '@change-review/application/events/handlers/task-deletion-reactions.handler';
import type { TeamDeletionReactions } from '@change-review/application/events/handlers/team-deletion-reactions.handler';
import type { ReviewWorkRunnersPort } from '@change-review/application/ports/review-work-runners.port';
import type { StickyCommentPosterPort } from '@change-review/application/ports/sticky-comment-poster.port';
import type { FollowPullRequests } from '@change-review/application/services/follow-pull-requests.service';
import type { HeldStacks } from '@change-review/application/services/held-stacks.service';
import type { ReceiveReviewComment } from '@change-review/application/services/receive-review-comment.service';
import type { SignalReviewing } from '@change-review/application/services/signal-reviewing.service';
import type { StackPushes } from '@change-review/application/services/stack-pushes.service';
import type { WakeSessionWaits } from '@change-review/application/services/wake-session-waits.service';
import type { ChangeStackCompleted } from '@change-review/domain/events/change-stack-completed.event';
import type { ChangeStackFailed } from '@change-review/domain/events/change-stack-failed.event';
import type { ChangeStackHeld } from '@change-review/domain/events/change-stack-held.event';
import type { ChangeStackRedrafted } from '@change-review/domain/events/change-stack-redrafted.event';
import type { ChangeStackRedraftingEnded } from '@change-review/domain/events/change-stack-redrafting-ended.event';
import type { ChangeStackTooLarge } from '@change-review/domain/events/change-stack-too-large.event';
import type { DecisionDisputed } from '@change-review/domain/events/decision-disputed.event';
import type { DecisionsRecorded } from '@change-review/domain/events/decisions-recorded.event';
import type { DecisionsRestored } from '@change-review/domain/events/decisions-restored.event';
import type { IncludedCommentPosted } from '@change-review/domain/events/included-comment-posted.event';
import type { IncludedCommentReturned } from '@change-review/domain/events/included-comment-returned.event';
import type { LeasedStackCheckDeleted } from '@change-review/domain/events/leased-stack-check-deleted.event';
import type { PushDiffLeaseReleased } from '@change-review/domain/events/push-diff-lease-released.event';
import type { PushDiffRecorded } from '@change-review/domain/events/push-diff-recorded.event';
import type { PushDiffReservationDropped } from '@change-review/domain/events/push-diff-reservation-dropped.event';
import type { ReviewCommentDeleted } from '@change-review/domain/events/review-comment-deleted.event';
import type { ReviewCommentEdited } from '@change-review/domain/events/review-comment-edited.event';
import type { ReviewCommentKnownOnGitHub } from '@change-review/domain/events/review-comment-known-on-github.event';
import type { ReviewCommentReplied } from '@change-review/domain/events/review-comment-replied.event';
import type { ReviewSubmitted } from '@change-review/domain/events/review-submitted.event';
import type { StackCheckLayersFailed } from '@change-review/domain/events/stack-check-layers-failed.event';
import type { StackCheckLeaseReleased } from '@change-review/domain/events/stack-check-lease-released.event';
import type { StackCheckReservationDropped } from '@change-review/domain/events/stack-check-reservation-dropped.event';
import type { StackChecked } from '@change-review/domain/events/stack-checked.event';
import {
  ASSIST_SESSION_SETTLED,
  type AssistSessionSettledIntegrationEvent,
} from '@shared-kernel/application/integration-events/assist-session-settled.integration-event';
import {
  DISPATCH_ENDED,
  type DispatchEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-ended.integration-event';
import {
  PULL_REQUEST_CLOSED,
  type PullRequestClosedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-closed.integration-event';
import {
  PULL_REQUEST_OPENED,
  type PullRequestOpenedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-opened.integration-event';
import {
  PULL_REQUEST_PUSHED,
  type PullRequestPushedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-pushed.integration-event';
import {
  PULL_REQUEST_REOPENED,
  type PullRequestReopenedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-reopened.integration-event';
import {
  REVIEW_COMMENT_RECEIVED,
  type ReviewCommentReceivedIntegrationEvent,
} from '@shared-kernel/application/integration-events/review-comment-received.integration-event';
import {
  RUN_RESUMED,
  type RunResumedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-resumed.integration-event';
import {
  TASK_ASKED,
  type TaskAskedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-asked.integration-event';
import {
  TASK_DELETED,
  type TaskDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-deleted.integration-event';
import {
  TASK_FINISHED,
  type TaskFinishedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-finished.integration-event';
import {
  TASK_MOVED,
  type TaskMovedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-moved.integration-event';
import {
  TASK_RUN_ASSIGNED,
  type TaskRunAssignedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-run-assigned.integration-event';
import {
  TASK_RUN_RELEASED,
  type TaskRunReleasedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-run-released.integration-event';
import {
  TASK_TURN_AWAITED,
  type TaskTurnAwaitedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-turn-awaited.integration-event';
import {
  TEAM_DELETED,
  type TeamDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import {
  type DomainEventSubscriber,
  subscribing,
} from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const changeReviewSubscribers = (
  reactions: ChangeStackReactions,
  poster: StickyCommentPosterPort,
  deleting: TaskDeletionReactions,
  teamDeleting: TeamDeletionReactions,
  reviews: ReviewReactions,
  receiving: ReceiveReviewComment,
  signalling: SignalReviewing,
  checks: StackCheckReactions,
  pullRequests: FollowPullRequests,
  decisions: DecisionReactions,
  runners: ReviewWorkRunnersPort,
  pushes: StackPushes,
  waking: WakeSessionWaits,
  held: HeldStacks,
): readonly DomainEventSubscriber[] => [
  subscribing<AssistSessionSettledIntegrationEvent>(
    'change-review.wake-on-assist-session-settled',
    [ASSIST_SESSION_SETTLED],
    (event) => waking.settled({ purpose: event.purpose, key: event.key }),
  ),
  subscribing<StackChecked | StackCheckLayersFailed>(
    'change-review.release-runner-of-checked-stack',
    ['stack-check.checked', 'stack-check.layers-failed'],
    (event) =>
      runners.checkReleased(
        event.checkId.stackId,
        event.runner ?? null,
        'at' in event ? event.at : undefined,
      ),
    { callsOut: true },
  ),
  subscribing<LeasedStackCheckDeleted>(
    'change-review.release-runner-of-deleted-check',
    ['stack-check.leased-check-deleted'],
    (event) =>
      runners.checkReleased(event.checkId.stackId, event.runner ?? null),
    { callsOut: true },
  ),
  subscribing<StackCheckLeaseReleased>(
    'change-review.release-runner-of-lapsed-check',
    ['stack-check.lease-released'],
    (event) => runners.checkReleased(event.checkId.stackId, event.runner),
    { callsOut: true },
  ),
  subscribing<PushDiffLeaseReleased>(
    'change-review.release-runner-of-push-diff',
    ['push-diff.lease-released'],
    (event) => runners.diffReleased(event.diffId, event.runner ?? null),
    { callsOut: true },
  ),
  subscribing<PushDiffRecorded>(
    'change-review.supersede-earlier-pushes',
    ['push-diff.recorded'],
    (event) => pushes.supersedeEarlier(event.diffId),
    { callsOut: true },
  ),
  subscribing<PushDiffReservationDropped>(
    'change-review.release-reserved-runner-of-push-diff',
    ['push-diff.reservation-dropped'],
    (event) => runners.reservationDropped(event.runner),
    { callsOut: true },
  ),
  subscribing<PullRequestPushedIntegrationEvent>(
    'change-review.diff-pushed-pull-request',
    [PULL_REQUEST_PUSHED],
    (event) =>
      pushes.pushed({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: event.pullRequest,
        head: event.head,
        baseTip: event.baseTip,
        pushedBy: event.pushedBy,
        byBot: event.byBot,
        pushedAt: new Date(event.pushedAt),
      }),
    { callsOut: true },
  ),
  subscribing<StackCheckReservationDropped>(
    'change-review.release-reserved-runner',
    ['stack-check.reservation-dropped'],
    (event) => runners.reservationDropped(event.runner),
    { callsOut: true },
  ),
  subscribing<ChangeStackCompleted>(
    'change-review.begin-check',
    ['change-stack.completed'],
    (event) => checks.onCompleted(event),
  ),
  subscribing<StackCheckLayersFailed>(
    'change-review.request-redraft',
    ['stack-check.layers-failed'],
    (event) => checks.onLayersFailed(event.checkId.stackId),
  ),
  subscribing<ChangeStackRedrafted>(
    'change-review.take-redrafted-layers',
    ['change-stack.redrafted'],
    (event) => checks.onRedrafted(event.stackId),
  ),
  subscribing<ChangeStackRedraftingEnded>(
    'change-review.retain-checked-layers',
    ['change-stack.redrafting-ended'],
    (event) => checks.onRedraftingEnded(event.stackId),
  ),
  subscribing<TaskRunAssignedIntegrationEvent>(
    'change-review.signal-reviewing',
    [TASK_RUN_ASSIGNED],
    (event) => signalling.signal(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<RunResumedIntegrationEvent>(
    'change-review.signal-review-resumed',
    [RUN_RESUMED],
    (event) => signalling.signalRun(RunId.of(event.runId)),
    { callsOut: true },
  ),
  subscribing<DispatchEndedIntegrationEvent>(
    'change-review.signal-reviewed',
    [DISPATCH_ENDED],
    (event) =>
      nonEmpty(event.taskId)
        ? signalling.signal(TaskId.of(event.taskId))
        : Promise.resolve(),
    { callsOut: true },
  ),
  subscribing<TaskTurnAwaitedIntegrationEvent>(
    'change-review.signal-review-awaited',
    [TASK_TURN_AWAITED],
    (event) => signalling.signal(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<PullRequestClosedIntegrationEvent>(
    'change-review.apply-pull-request-close',
    [PULL_REQUEST_CLOSED],
    (event) =>
      pullRequests.closed({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: PullRequestUrl.of(event.pullRequest),
        repository: Repository.of(event.repository),
        merge: event.merged ? { commit: event.mergeCommit } : null,
        closedAt: nonEmpty(event.closedAt) ? new Date(event.closedAt) : null,
        stateAt: nonEmpty(event.stateAt) ? new Date(event.stateAt) : null,
      }),
  ),
  subscribing<PullRequestReopenedIntegrationEvent>(
    'change-review.apply-pull-request-reopening',
    [PULL_REQUEST_REOPENED],
    (event) =>
      pullRequests.reopened({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: PullRequestUrl.of(event.pullRequest),
        reopenedAt: nonEmpty(event.reopenedAt)
          ? new Date(event.reopenedAt)
          : null,
        stateAt: nonEmpty(event.stateAt) ? new Date(event.stateAt) : null,
      }),
  ),
  subscribing<ChangeStackCompleted>(
    'change-review.post-stack-comment-on-completed',
    ['change-stack.completed'],
    (event) => reactions.onCompleted(event),
    { callsOut: true },
  ),
  subscribing<ChangeStackTooLarge>(
    'change-review.post-stack-comment-on-too-large',
    ['change-stack.too-large'],
    (event) => reactions.onTooLarge(event),
    { callsOut: true },
  ),
  subscribing<ChangeStackFailed>(
    'change-review.post-stack-comment-on-failed',
    ['change-stack.failed'],
    (event) => reactions.onFailed(event),
    { callsOut: true },
  ),
  subscribing<StackChecked>(
    'change-review.post-stack-comment-on-checked',
    ['stack-check.checked'],
    (event) => reactions.onChecked(event),
    { callsOut: true },
  ),
  subscribing<PullRequestOpenedIntegrationEvent>(
    'change-review.post-stack-comment-on-pull-request',
    [PULL_REQUEST_OPENED],
    (event) => poster.ofTask(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<DecisionsRecorded>(
    'change-review.post-decisions-comment',
    ['decision-set.recorded'],
    (event) => decisions.onRecorded(event),
    { callsOut: true },
  ),
  subscribing<DecisionsRestored>(
    'change-review.post-decisions-comment-on-restored',
    ['decision-set.restored'],
    (event) => decisions.onRestored(event),
    { callsOut: true },
  ),
  subscribing<DecisionDisputed>(
    'change-review.post-decisions-comment-on-dispute',
    ['decision-set.disputed'],
    (event) => decisions.onDisputed(event),
    { callsOut: true },
  ),
  subscribing<PullRequestOpenedIntegrationEvent>(
    'change-review.post-decisions-comment-on-open',
    [PULL_REQUEST_OPENED],
    (event) => decisions.onPullRequestOpened(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<TaskDeletedIntegrationEvent>(
    'change-review.drop-deliveries-of-deleted-task',
    [TASK_DELETED],
    (event) => deleting.dropDeliveries(TaskId.of(event.taskId)),
  ),
  subscribing<TaskDeletedIntegrationEvent>(
    'change-review.remove-reviews-of-deleted-task',
    [TASK_DELETED],
    (event) => deleting.removeReviews(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<TaskDeletedIntegrationEvent>(
    'change-review.remove-review-comments-of-deleted-task',
    [TASK_DELETED],
    (event) => deleting.removeComments(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<TaskDeletedIntegrationEvent>(
    'change-review.remove-stack-checks-of-deleted-task',
    [TASK_DELETED],
    (event) => deleting.removeChecks(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<TaskDeletedIntegrationEvent>(
    'change-review.remove-question-answers-of-deleted-task',
    [TASK_DELETED],
    (event) => deleting.removeAnswers(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<TaskDeletedIntegrationEvent>(
    'change-review.remove-change-stacks-of-deleted-task',
    [TASK_DELETED],
    (event) => deleting.removeStacks(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<TaskDeletedIntegrationEvent>(
    'change-review.remove-decision-sets-of-deleted-task',
    [TASK_DELETED],
    (event) => deleting.removeDecisions(TaskId.of(event.taskId)),
  ),
  subscribing<TaskDeletedIntegrationEvent>(
    'change-review.remove-push-diffs-of-deleted-task',
    [TASK_DELETED],
    (event) => deleting.removePushDiffs(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'change-review.remove-stack-checks-of-deleted-team',
    [TEAM_DELETED],
    (event) => teamDeleting.removeChecks(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'change-review.remove-question-answers-of-deleted-team',
    [TEAM_DELETED],
    (event) => teamDeleting.removeAnswers(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'change-review.remove-change-stacks-of-deleted-team',
    [TEAM_DELETED],
    (event) => teamDeleting.removeStacks(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
  subscribing<ReviewSubmitted>(
    'change-review.post-review',
    ['review.submitted'],
    (event) => reviews.onSubmitted(event),
  ),
  subscribing<IncludedCommentPosted>(
    'change-review.record-posted-comment',
    ['review.included-comment-posted'],
    (event) => reviews.onCommentPosted(event),
  ),
  subscribing<IncludedCommentReturned>(
    'change-review.return-comment-to-draft',
    ['review.included-comment-returned'],
    (event) => reviews.onCommentReturned(event),
  ),
  // Calls out to nothing, but outside a transaction each answer is saved in its own.
  subscribing<ReviewCommentKnownOnGitHub>(
    'change-review.thread-early-answers',
    ['review-comment.known-on-github'],
    (event) => reviews.onKnownOnGitHub(event),
    { callsOut: true },
  ),
  subscribing<ReviewCommentReplied>(
    'change-review.post-reply',
    ['review-comment.replied'],
    (event) => reviews.onReplied(event),
  ),
  subscribing<ReviewCommentEdited>(
    'change-review.edit-on-github',
    ['review-comment.edited'],
    (event) => reviews.onEdited(event),
  ),
  subscribing<ReviewCommentDeleted>(
    'change-review.delete-on-github',
    ['review-comment.deleted'],
    (event) => reviews.onDeleted(event),
  ),
  subscribing<ReviewCommentReceivedIntegrationEvent>(
    'change-review.receive-review-comment',
    [REVIEW_COMMENT_RECEIVED],
    (event) =>
      receiving.receive({
        workspaceId: WorkspaceId.of(event.workspaceId),
        action: event.action,
        pullRequest: event.pullRequest,
        comment: {
          id: event.commentId,
          url: event.url,
          path: event.path,
          ...(event.subject === 'file'
            ? { subject: 'file' as const }
            : {
                subject: 'line' as const,
                side: event.side,
                line: event.line,
                startLine: event.startLine,
              }),
          body: event.body,
          inReplyToId: event.inReplyToId,
          login: event.login,
          writtenAt: nonEmpty(event.writtenAt)
            ? new Date(event.writtenAt)
            : null,
          updatedAt: nonEmpty(event.updatedAt)
            ? new Date(event.updatedAt)
            : null,
        },
      }),
  ),
  subscribing<ChangeStackHeld>(
    'change-review.draft-settled-stacks-on-held',
    ['change-stack.held'],
    (event) => held.settled(event.taskId),
    { callsOut: true },
  ),
  subscribing<DispatchEndedIntegrationEvent>(
    'change-review.draft-settled-stacks-on-dispatch-ended',
    [DISPATCH_ENDED],
    (event) =>
      nonEmpty(event.taskId)
        ? held.settled(TaskId.of(event.taskId))
        : Promise.resolve(),
    { callsOut: true },
  ),
  subscribing<
    | TaskAskedIntegrationEvent
    | TaskFinishedIntegrationEvent
    | TaskMovedIntegrationEvent
    | TaskRunReleasedIntegrationEvent
  >(
    'change-review.draft-settled-stacks-on-task-stopped',
    [TASK_ASKED, TASK_FINISHED, TASK_MOVED, TASK_RUN_RELEASED],
    (event) => held.settled(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<TaskTurnAwaitedIntegrationEvent>(
    'change-review.draft-settled-stacks-on-turn-awaited',
    [TASK_TURN_AWAITED],
    (event) => held.settled(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<PullRequestOpenedIntegrationEvent>(
    'change-review.draft-settled-stacks-on-pull-request',
    [PULL_REQUEST_OPENED],
    (event) => held.settled(TaskId.of(event.taskId)),
    { callsOut: true },
  ),
  subscribing<ChangeStackCompleted>(
    'change-review.copy-drafted-stack-to-held-twins',
    ['change-stack.completed'],
    (event) => (event.taskId ? held.drafted(event.stackId) : Promise.resolve()),
  ),
];
