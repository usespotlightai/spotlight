import type { OpenLeftCandidatePullRequestCommand } from '@replays/application/commands/open-left-candidate-pull-request.command';
import type { LinesPort } from '@replays/application/ports/lines.port';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { UnknownSearchError } from '@replays/domain/exceptions/unknown-search.error';
import { UnknownStationError } from '@replays/domain/exceptions/unknown-station.error';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import {
  forbiddenTo,
  type ResourceUpdated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

// A person opens the config pull request of the best candidate a search left to a person.
export class OpenLeftCandidatePullRequestHandler implements CommandHandlerPort<
  OpenLeftCandidatePullRequestCommand,
  ResourceUpdated
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly searches: SearchRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly lines: LinesPort,
    private readonly ids: IdGeneratorPort,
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

      const { lineId, stationId } = search.station;
      const station = await this.lines.station(lineId, stationId);

      if (!station) {
        throw new UnknownStationError(stationId.value);
      }

      await this.transaction.inTransaction(async () => {
        const locked = await this.searches.locked(search.id);

        if (!locked) {
          throw new UnknownSearchError(command.searchId);
        }

        const taken = locked.leftCandidateTaken();
        const proposal = taken.proposals.find(
          (each) =>
            taken.pick?.outcome === 'picked' &&
            each.candidateId.equals(taken.pick.candidateId),
        );

        if (!proposal) {
          throw new UnknownSearchError(command.searchId);
        }

        await this.searches.save(taken);
        await this.pullRequests.add(
          ConfigPullRequest.pick({
            id: ConfigPullRequestId.of(this.ids.generate()),
            searchId: taken.id,
            candidateId: proposal.candidateId,
            station: taken.station,
            stationKey: station.key,
            candidateName: proposal.name,
            lineKey: station.lineKey,
            source: station.source,
            at: this.clock.now(),
            by: ChangeActor.of(command.actor, taken.workspaceId),
          }),
        );
      });

      return { outcome: 'updated', id: search.id.value };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
