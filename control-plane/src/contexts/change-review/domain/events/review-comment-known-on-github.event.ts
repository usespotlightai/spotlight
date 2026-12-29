import type { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// Spotlight now knows the number of the comment on GitHub, by which answers name it.
export class ReviewCommentKnownOnGitHub implements DomainEvent {
  readonly kind = 'review-comment.known-on-github';

  constructor(
    readonly commentId: ReviewCommentId,
    readonly workspaceId: WorkspaceId,
    readonly taskId: TaskId,
  ) {}
}
