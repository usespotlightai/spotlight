import type { OpenLeftCandidatePullRequestCommand } from '@replays/application/commands/open-left-candidate-pull-request.command';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { SetHealths } from '@replays/application/services/set-healths.service';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
import { UnknownSearchError } from '@replays/domain/exceptions/unknown-search.error';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  forbiddenTo,
  type ResourceUpdated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

// A person takes the best candidate a search left to a person; its config pull request opens like any pick's, in their name.
export class OpenLeftCandidatePullRequestHandler implements CommandHandlerPort<
  OpenLeftCandidatePullRequestCommand,
  ResourceUpdated
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly searches: SearchRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly healths: SetHealths,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(
    command: OpenLeftCandidatePullRequestCommand,
  ): Promise<ResourceUpdated> {
    try {
      const access = await this.access.forTeam(
        command.teamId,
        command.actor.principal,
      );
      const search = await this.access.searchOn(access, command.searchId);

      if (!access.mayPlan) {
        return forbiddenTo('plan');
      }

      const { stationId } = search.station;

      if (await this.pullRequests.openAtStation(stationId)) {
        throw new PullRequestOpenAtStationError(stationId);
      }

      const { fingerprint } = await this.healths.standardAt(search.station);

      await this.transaction.inTransaction(async () => {
        const locked = await this.searches.locked(search.id);

        if (!locked) {
          throw new UnknownSearchError(command.searchId);
        }

        await this.searches.save(
          locked.leftCandidateTaken(
            ChangeActor.of(command.actor, locked.workspaceId),
            fingerprint,
            this.clock.now(),
          ),
        );
      });

      return { outcome: 'updated', id: search.id.value };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
