import type { StopCanaryCommand } from '@replays/application/commands/stop-canary.command';
import { reviseCanary } from '@replays/application/services/canary-revisions';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import { UnknownCanaryError } from '@replays/domain/exceptions/unknown-canary.error';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import {
  forbiddenTo,
  type ResourceUpdated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class StopCanaryHandler implements CommandHandlerPort<
  StopCanaryCommand,
  ResourceUpdated
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly canaries: CanaryRepository,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: StopCanaryCommand): Promise<ResourceUpdated> {
    try {
      const access = await this.access.forTeam(
        command.teamId,
        command.actor.principal,
      );
      const canary = await this.canaries.find(CanaryId.of(command.canaryId));

      if (!canary || !access.sees(canary.station)) {
        throw new UnknownCanaryError(command.canaryId);
      }
      if (!access.mayPlan) {
        return forbiddenTo('plan');
      }

      // One that ended meanwhile is refused, as one that had ended before.
      const stopped = await reviseCanary(
        this.canaries,
        this.clock,
        canary,
        async (current) =>
          current.stop(
            'stopped-by-person',
            this.clock.now(),
            command.actor.principal.userId,
          ),
      );

      if (!stopped) {
        throw new UnknownCanaryError(command.canaryId);
      }

      return { outcome: 'updated', id: canary.id.value };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
