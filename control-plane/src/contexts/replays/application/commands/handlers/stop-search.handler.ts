import type { StopSearchCommand } from '@replays/application/commands/stop-search.command';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { UnknownSearchError } from '@replays/domain/exceptions/unknown-search.error';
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

export class StopSearchHandler implements CommandHandlerPort<
  StopSearchCommand,
  ResourceUpdated
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly searches: SearchRepository,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(command: StopSearchCommand): Promise<ResourceUpdated> {
    try {
      const access = await this.access.forTeam(
        command.teamId,
        command.actor.principal,
      );
      const search = await this.access.searchOn(access, command.searchId);

      if (!access.mayPlan) {
        return forbiddenTo('plan');
      }

      await this.transaction.inTransaction(async () => {
        const locked = await this.searches.locked(search.id);

        if (!locked) {
          throw new UnknownSearchError(command.searchId);
        }

        await this.searches.save(
          locked.stop(
            this.clock.now(),
            ChangeActor.of(command.actor, locked.workspaceId),
          ),
        );
      });

      return { outcome: 'updated', id: search.id.value };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
