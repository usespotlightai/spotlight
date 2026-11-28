import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CONFIG_CHANGE_OUTCOME_LOCKS = Symbol(
  'INSIGHTS_CONFIG_CHANGE_OUTCOME_LOCKS',
);

export interface ConfigChangeOutcomeLocksPort {
  atStation<T>(stationId: StationId, work: () => Promise<T>): Promise<T>;
  atPullRequest<T>(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    work: () => Promise<T>,
  ): Promise<T>;
}
