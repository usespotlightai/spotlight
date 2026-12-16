import type {
  StationLiveConfig,
  StationLiveConfigsPort,
} from '@maintenance/application/ports/station-live-configs.port';
import { patternAskingAs } from '@maintenance/infrastructure/acl/search-ask-name';
import type { StationSearchRequestsPort } from '@replays/application/ports/station-search-requests.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class StationLiveConfigs implements StationLiveConfigsPort {
  constructor(private readonly searches: StationSearchRequestsPort) {}

  async liveConfig(
    lineId: LineId,
    stationId: StationId,
  ): Promise<StationLiveConfig | null> {
    const live = await this.searches.liveConfig({
      lineId: lineId.value,
      stationId: stationId.value,
    });

    if (!live) {
      return null;
    }

    const { pullRequest } = live;

    return {
      runFingerprint: live.agentFingerprint,
      change: pullRequest && {
        pullRequest: PullRequestUrl.of(pullRequest.url),
        searchId: pullRequest.searchId,
        liveSince: pullRequest.appliedAt,
      },
      searchedBy: live.searchedFor.flatMap((name) => {
        const asker = patternAskingAs(name);

        return asker ? [asker] : [];
      }),
    };
  }
}
