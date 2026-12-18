import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const STATION_LIVE_CONFIGS = Symbol('MAINTENANCE_STATION_LIVE_CONFIGS');

// The newest merged config pull request that made a station's live config, and its search when a search proposed it. liveSince: on Spotlight's clock, when it saw the station take it; null until it did. askedBy: the patterns that asked that search, none for a person's pull request or a search no pattern asked.
interface LiveConfigChange {
  readonly pullRequest: PullRequestUrl;
  readonly searchId: string | null;
  readonly liveSince: Date | null;
  readonly askedBy: readonly PatternId[];
}

export interface StationLiveConfig {
  // The live config without its judge: a judge-only change leaves it, and how runs behave, as they were.
  readonly runFingerprint: string;
  readonly change: LiveConfigChange | null;
  // The patterns that asked the searches whose merged config pull requests at the station stand.
  readonly searchedBy: readonly PatternId[];
}

export interface StationLiveConfigsPort {
  // Null while the station has no live config Spotlight can read.
  liveConfig(
    lineId: LineId,
    stationId: StationId,
  ): Promise<StationLiveConfig | null>;
}
