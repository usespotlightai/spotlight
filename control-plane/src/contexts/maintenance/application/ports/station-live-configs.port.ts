import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const STATION_LIVE_CONFIGS = Symbol('MAINTENANCE_STATION_LIVE_CONFIGS');

// The merged config pull request that made a station's live config, and its search when a search proposed it. liveSince: on Spotlight's clock, when it saw the station take it; null until it did.
interface LiveConfigChange {
  readonly pullRequest: PullRequestUrl;
  readonly searchId: string | null;
  readonly liveSince: Date | null;
}

export interface StationLiveConfig {
  readonly fingerprint: string;
  readonly change: LiveConfigChange | null;
}

export interface StationLiveConfigsPort {
  // Null while the station has no live config Spotlight can read.
  liveConfig(
    lineId: LineId,
    stationId: StationId,
  ): Promise<StationLiveConfig | null>;
}
