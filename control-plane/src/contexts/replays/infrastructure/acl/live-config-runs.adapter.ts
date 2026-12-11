import type { StationConfigRunsPort } from '@insights/application/ports/station-config-runs.port';
import type { LiveConfigRunsPort } from '@replays/application/ports/live-config-runs.port';
import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import {
  type LiveRunsOfConfig,
  PRICED_LIVE_RUNS,
} from '@replays/domain/services/comparable-sample';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';

export class LiveConfigRuns implements LiveConfigRunsPort {
  constructor(private readonly runs: StationConfigRunsPort) {}

  async of(
    station: ReplayedStation,
    config: {
      readonly fingerprint: StationFingerprint;
      readonly agentFingerprint: StationFingerprint;
    },
    currency: string,
  ): Promise<LiveRunsOfConfig> {
    const read = await this.runs.of(
      {
        workspaceId: station.workspaceId.value,
        teamId: station.teamId.value,
        stationId: station.stationId.value,
      },
      {
        fingerprint: config.fingerprint.value,
        agentFingerprint: config.agentFingerprint.value,
      },
      { currency, latest: PRICED_LIVE_RUNS },
    );

    return {
      onConfig: read.onConfig,
      onOtherConfigs: read.onOtherConfigs,
      latestCosts: read.latestCosts.map((each) =>
        Money.of(each.amount, each.currency),
      ),
      newestAt: read.newestEndedAt,
    };
  }
}
