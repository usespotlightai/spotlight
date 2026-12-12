import type { ReviewDismissalsPort as GitHubReviewDismissalsPort } from '@github/application/ports/review-dismissals.port';
import type { ReviewDismissalsPort } from '@maintenance/application/ports/review-dismissals.port';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class ReviewDismissals implements ReviewDismissalsPort {
  constructor(private readonly github: GitHubReviewDismissalsPort) {}

  dismissed(
    workspaceId: WorkspaceId,
    pullRequest: string,
    reviewId: number,
  ): Promise<boolean> {
    return this.github.dismissed(
      workspaceId,
      PullRequestUrl.of(pullRequest),
      reviewId,
    );
  }
}
