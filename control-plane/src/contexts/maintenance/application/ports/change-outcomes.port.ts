import type { StationOutcome } from '@maintenance/domain/services/config-change-verdict';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CHANGE_OUTCOMES = Symbol('MAINTENANCE_CHANGE_OUTCOMES');

export interface ChangeOutcomeAsk {
  readonly workspaceId: WorkspaceId;
  readonly stationId: StationId;
  readonly pullRequest: PullRequestUrl;
}

// Insights' outcome of a merged config change at its station: Insights owns whether the change made the station worse.
export interface ChangeOutcomesPort {
  atStation(ask: ChangeOutcomeAsk): Promise<StationOutcome>;
}
