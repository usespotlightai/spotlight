import type { ReviewDismissalsPort } from '@github/application/ports/review-dismissals.port';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class ReviewDismissals implements ReviewDismissalsPort {
  constructor(
    private readonly pullRequests: Pick<PullRequestRepository, 'numbered'>,
  ) {}

  async dismissed(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    reviewId: number,
  ): Promise<boolean> {
    const repository = pullRequest.repository;
    const number = pullRequest.number;

    if (!repository || number === null) {
      return false;
    }

    const known = await this.pullRequests.numbered(
      workspaceId,
      repository,
      number,
    );

    return known?.dismissed(reviewId) ?? false;
  }
}
