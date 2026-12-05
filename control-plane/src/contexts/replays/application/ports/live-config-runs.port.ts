import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import type { LiveRunsOfConfig } from '@replays/domain/services/comparable-sample';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';

export const LIVE_CONFIG_RUNS = Symbol('REPLAYS_LIVE_CONFIG_RUNS');

export interface LiveConfigRunsPort {
  // The station's live runs on the config's agent (the config without its judge) and on others, and what its latest runs on it priced in the currency cost.
  of(
    station: ReplayedStation,
    config: {
      readonly fingerprint: StationFingerprint;
      readonly agentFingerprint: StationFingerprint;
    },
    currency: string,
  ): Promise<LiveRunsOfConfig>;
}
