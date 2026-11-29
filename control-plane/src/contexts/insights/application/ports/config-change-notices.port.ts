import type { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CONFIG_CHANGE_NOTICES = Symbol('INSIGHTS_CONFIG_CHANGE_NOTICES');

export interface WorseConfigChangeNotice {
  readonly outcomeId: ConfigChangeOutcomeId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly stationId: StationId;
  readonly pullRequest: PullRequestUrl | null;
  readonly headline: string;
  readonly points: readonly string[];
}

export interface AdvisedOutcome {
  readonly outcomeId: ConfigChangeOutcomeId;
  readonly teamId: TeamId;
}

export interface ConfigChangeNoticesPort {
  adviseWorse(notice: WorseConfigChangeNotice): Promise<void>;
  resolveWorse(outcome: AdvisedOutcome): Promise<void>;
}
