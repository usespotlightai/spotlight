import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ReviewCommentReply {
  readonly workspaceId: WorkspaceId;
  readonly repository: Repository;
  readonly pullRequest: PullRequestUrl;
  readonly reviewComment: string;
  readonly body: string;
  readonly resolve: boolean;
}

// Where the reply went: into the thread of a comment on a line, or onto the pull request, where no thread can be resolved.
export type ReviewCommentReplied = 'in-thread' | 'on-pull-request';

export const REVIEW_COMMENTS = Symbol('REVIEW_COMMENTS');

export interface ReviewCommentsPort {
  reply(reply: ReviewCommentReply): Promise<ReviewCommentReplied>;
}
