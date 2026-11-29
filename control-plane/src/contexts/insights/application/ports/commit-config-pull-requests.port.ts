import type { FoundPullRequest } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import type { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const COMMIT_CONFIG_PULL_REQUESTS = Symbol(
  'INSIGHTS_COMMIT_CONFIG_PULL_REQUESTS',
);

export interface CommitConfigPullRequestsPort {
  of(
    workspaceId: WorkspaceId,
    commit: SourceCommit,
  ): Promise<readonly FoundPullRequest[]>;
}
