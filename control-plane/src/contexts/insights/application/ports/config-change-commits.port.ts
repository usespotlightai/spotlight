import type { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const CONFIG_CHANGE_COMMITS = Symbol('INSIGHTS_CONFIG_CHANGE_COMMITS');

export interface ConfigChangeWindow {
  readonly stationId: StationId;
  readonly after: Date;
  readonly upTo: Date;
}

export interface ConfigChangeCommitsPort {
  appliedWithin(window: ConfigChangeWindow): Promise<SourceCommit | null>;
}
