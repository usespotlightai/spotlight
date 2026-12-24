import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export type CommentPlace =
  | { readonly subject: 'file' }
  | {
      readonly subject: 'line';
      readonly side: 'old' | 'new';
      readonly line: number | null;
      readonly startLine: number | null;
    };

export type ReceivedComment = {
  readonly id: number;
  readonly url: string;
  readonly path: string;
  readonly body: string;
  readonly inReplyToId: number | null;
  readonly login: string | null;
  readonly byBot: boolean;
  readonly outside: boolean;
  readonly writtenAt: Date | null;
  // When GitHub last changed it: at its latest edit, or when it was written.
  readonly updatedAt: Date | null;
  readonly commitId: string | null;
} & CommentPlace;

export type CommentAction = 'created' | 'edited' | 'deleted';

export class ReviewCommentReceived implements DomainEvent {
  readonly kind = 'pull-request.review-comment-received';

  constructor(
    readonly workspaceId: WorkspaceId,
    readonly action: CommentAction,
    readonly pullRequest: PullRequestUrl,
    readonly comment: ReceivedComment,
  ) {}
}
