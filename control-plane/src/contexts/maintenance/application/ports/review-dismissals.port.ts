import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const REVIEW_DISMISSALS = Symbol('MAINTENANCE_REVIEW_DISMISSALS');

// Whether a person dismissed a GitHub review on the pull request, even before Spotlight recorded the review.
export interface ReviewDismissalsPort {
  dismissed(
    workspaceId: WorkspaceId,
    pullRequest: string,
    reviewId: number,
  ): Promise<boolean>;
}
