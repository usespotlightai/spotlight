import { ChangeStackBecameReady } from '@change-review/domain/events/change-stack-became-ready.event';
import { ChangeStackCompleted } from '@change-review/domain/events/change-stack-completed.event';
import { ChangeStackFailed } from '@change-review/domain/events/change-stack-failed.event';
import { ChangeStackHeld } from '@change-review/domain/events/change-stack-held.event';
import { ChangeStackRedrafted } from '@change-review/domain/events/change-stack-redrafted.event';
import { ChangeStackRedraftingEnded } from '@change-review/domain/events/change-stack-redrafting-ended.event';
import { ChangeStackTooLarge } from '@change-review/domain/events/change-stack-too-large.event';
import { DecisionDisputed } from '@change-review/domain/events/decision-disputed.event';
import { DecisionsRecorded } from '@change-review/domain/events/decisions-recorded.event';
import { DecisionsRestored } from '@change-review/domain/events/decisions-restored.event';
import { IncludedCommentPosted } from '@change-review/domain/events/included-comment-posted.event';
import { IncludedCommentReturned } from '@change-review/domain/events/included-comment-returned.event';
import { LeasedStackCheckDeleted } from '@change-review/domain/events/leased-stack-check-deleted.event';
import { PushDiffLeaseReleased } from '@change-review/domain/events/push-diff-lease-released.event';
import { PushDiffRecorded } from '@change-review/domain/events/push-diff-recorded.event';
import { PushDiffRequeued } from '@change-review/domain/events/push-diff-requeued.event';
import { PushDiffReservationDropped } from '@change-review/domain/events/push-diff-reservation-dropped.event';
import { PushDiffUnclaimed } from '@change-review/domain/events/push-diff-unclaimed.event';
import { ReviewCommentDeleted } from '@change-review/domain/events/review-comment-deleted.event';
import { ReviewCommentEdited } from '@change-review/domain/events/review-comment-edited.event';
import { ReviewCommentKnownOnGitHub } from '@change-review/domain/events/review-comment-known-on-github.event';
import { ReviewCommentReplied } from '@change-review/domain/events/review-comment-replied.event';
import { ReviewPosted } from '@change-review/domain/events/review-posted.event';
import { ReviewSubmitted } from '@change-review/domain/events/review-submitted.event';
import { StackCheckLayersFailed } from '@change-review/domain/events/stack-check-layers-failed.event';
import { StackCheckLeaseReleased } from '@change-review/domain/events/stack-check-lease-released.event';
import { StackCheckQueued } from '@change-review/domain/events/stack-check-queued.event';
import { StackCheckRedrafted } from '@change-review/domain/events/stack-check-redrafted.event';
import { StackCheckReservationDropped } from '@change-review/domain/events/stack-check-reservation-dropped.event';
import { StackCheckUnclaimed } from '@change-review/domain/events/stack-check-unclaimed.event';
import { StackChecked } from '@change-review/domain/events/stack-checked.event';
import { TrialStackSettled } from '@change-review/domain/events/trial-stack-settled.event';
import { AuthorName } from '@change-review/domain/value-objects/author-name.vo';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import { DecisionDisputeId } from '@change-review/domain/value-objects/decision-dispute-id.vo';
import { DecisionId } from '@change-review/domain/value-objects/decision-id.vo';
import { DecisionMerge } from '@change-review/domain/value-objects/decision-merge.vo';
import { DecisionSetId } from '@change-review/domain/value-objects/decision-set-id.vo';
import { DecisionStatus } from '@change-review/domain/value-objects/decision-status.vo';
import { DeliveryAttempts } from '@change-review/domain/value-objects/delivery-attempts.vo';
import { DeliveryFailure } from '@change-review/domain/value-objects/delivery-failure.vo';
import { Diff } from '@change-review/domain/value-objects/diff.vo';
import { DraftingJob } from '@change-review/domain/value-objects/drafting-job.vo';
import { DraftingRound } from '@change-review/domain/value-objects/drafting-round.vo';
import { FilePath } from '@change-review/domain/value-objects/file-path.vo';
import { FollowedPullRequest } from '@change-review/domain/value-objects/followed-pull-request.vo';
import { GradingRound } from '@change-review/domain/value-objects/grading-round.vo';
import { PendingOwnEdits } from '@change-review/domain/value-objects/pending-own-edits.vo';
import { PushDiffId } from '@change-review/domain/value-objects/push-diff-id.vo';
import { Pusher } from '@change-review/domain/value-objects/pusher.vo';
import { QuestionAnswerId } from '@change-review/domain/value-objects/question-answer-id.vo';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { RepositoryStack } from '@change-review/domain/value-objects/repository-stack.vo';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import { ReviewDeliveryId } from '@change-review/domain/value-objects/review-delivery-id.vo';
import { ReviewId } from '@change-review/domain/value-objects/review-id.vo';
import { RunAttempt } from '@change-review/domain/value-objects/run-attempt.vo';
import { RunnerAssignment } from '@change-review/domain/value-objects/runner-assignment.vo';
import { RunnerClaim } from '@change-review/domain/value-objects/runner-claim.vo';
import { SessionFailure } from '@change-review/domain/value-objects/session-failure.vo';
import { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import { StackInLine } from '@change-review/domain/value-objects/stack-in-line.vo';
import { StackProblem } from '@change-review/domain/value-objects/stack-problem.vo';
import { TeamStanding } from '@change-review/domain/value-objects/team-standing.vo';
import { WorkingCopyPath } from '@change-review/domain/value-objects/working-copy-path.vo';

export const CHANGE_REVIEW_PAYLOAD_TYPES = [
  AuthorName,
  ChangeStackId,
  RunAttempt,
  PendingOwnEdits,
  RunnerClaim,
  RunnerAssignment,
  Diff,
  RepositoryName,
  RepositoryStack,
  ReviewAnchor,
  QuestionAnswerId,
  ReviewCommentId,
  ReviewId,
  ReviewDeliveryId,
  ReviewAuthor,
  CheckRequest,
  StackFacts,
  StackCheckId,
  StackChecked,
  TrialStackSettled,
  ChangeStackRedrafted,
  ChangeStackRedraftingEnded,
  ChangeStackCompleted,
  ChangeStackFailed,
  ChangeStackHeld,
  ChangeStackTooLarge,
  ChangeStackBecameReady,
  StackCheckReservationDropped,
  StackCheckLeaseReleased,
  StackCheckQueued,
  StackCheckRedrafted,
  StackCheckUnclaimed,
  PushDiffId,
  PushDiffLeaseReleased,
  PushDiffRecorded,
  PushDiffRequeued,
  PushDiffUnclaimed,
  PushDiffReservationDropped,
  LeasedStackCheckDeleted,
  StackCheckLayersFailed,
  IncludedCommentReturned,
  IncludedCommentPosted,
  ReviewCommentDeleted,
  ReviewCommentKnownOnGitHub,
  ReviewCommentReplied,
  ReviewCommentEdited,
  ReviewPosted,
  ReviewSubmitted,
  DecisionId,
  DecisionMerge,
  CommitSha,
  Pusher,
  FilePath,
  FollowedPullRequest,
  WorkingCopyPath,
  DecisionSetId,
  DecisionStatus,
  DeliveryAttempts,
  DeliveryFailure,
  DecisionsRecorded,
  DecisionsRestored,
  DecisionDisputeId,
  DecisionDisputed,
  TeamStanding,
  StackInLine,
  StackProblem,
  SessionFailure,
  DraftingJob,
  DraftingRound,
  GradingRound,
] as const;
