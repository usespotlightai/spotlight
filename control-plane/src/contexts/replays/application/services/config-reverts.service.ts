import type {
  ConfigRevertOutcome,
  ConfigRevertRequest,
  ConfigRevertsPort,
} from '@replays/application/ports/config-reverts.port';
import type { LinesPort } from '@replays/application/ports/lines.port';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { ConfigPullRequestVersionConflictError } from '@replays/domain/exceptions/config-pull-request-version-conflict.error';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const refused = (reason: string): ConfigRevertOutcome => ({
  outcome: 'refused',
  reason,
});

const proposed = (pullRequest: ConfigPullRequest): ConfigRevertOutcome => ({
  outcome: 'proposed',
  pullRequestId: pullRequest.id.value,
});

// A merged pick that made its station worse is undone first by a revert pull request, which needs no search; a person decides on it as on the pick.
export class ConfigReverts implements ConfigRevertsPort {
  constructor(
    private readonly pullRequests: Pick<
      ConfigPullRequestRepository,
      'add' | 'fromHost' | 'revertOf' | 'openAtStation'
    >,
    private readonly lines: Pick<LinesPort, 'station'>,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async propose(request: ConfigRevertRequest): Promise<ConfigRevertOutcome> {
    const workspaceId = WorkspaceId.of(request.workspaceId);
    const url = PullRequestUrl.of(request.pullRequest);
    const { repository, number } = url;
    const pick =
      repository && number !== null
        ? await this.pullRequests.fromHost(workspaceId, {
            hostId: null,
            repository: repository.value,
            number,
          })
        : null;

    if (!pick) {
      return refused('Spotlight did not open this pull request.');
    }

    const earlier = await this.pullRequests.revertOf(pick.id);

    if (earlier) {
      return proposed(earlier);
    }
    if (!pick.revertable) {
      return refused('The change is not live at the station.');
    }

    const { lineId, stationId } = pick.station;
    const station = await this.lines.station(lineId, stationId);

    if (!station) {
      return refused('The station is no longer on the line.');
    }
    if (await this.pullRequests.openAtStation(stationId)) {
      return refused('A config pull request for the station is open.');
    }

    const revert = ConfigPullRequest.proposeRevert({
      id: ConfigPullRequestId.of(this.ids.generate()),
      of: pick,
      lineKey: station.lineKey,
      source: station.source,
      at: this.clock.now(),
      by: ChangeActor.spotlight(workspaceId),
    });

    try {
      await this.transaction.inTransaction(() => this.pullRequests.add(revert));
    } catch (error) {
      // A duplicate change-worse delivery that proposed the same revert at once wins the pick's one revert.
      const raced =
        error instanceof ConfigPullRequestVersionConflictError
          ? await this.pullRequests.revertOf(pick.id)
          : null;

      if (raced) {
        return proposed(raced);
      }
      if (!(error instanceof PullRequestOpenAtStationError)) {
        throw error;
      }

      return refused('A config pull request for the station is open.');
    }

    return proposed(revert);
  }
}
