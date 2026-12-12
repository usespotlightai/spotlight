import type { SendHeldJudgeProposalCommand } from '@replays/application/commands/send-held-judge-proposal.command';
import type { JudgeProposals } from '@replays/application/services/judge-proposals.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import {
  forbiddenTo,
  type ResourceUpdated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

// A person sends the judge proposal Spotlight held for want of work people sent back (R11-P3-20); its config pull request opens in their name.
export class SendHeldJudgeProposalHandler implements CommandHandlerPort<
  SendHeldJudgeProposalCommand,
  ResourceUpdated
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly proposals: Pick<JudgeProposals, 'sentByAPerson'>,
  ) {}

  async execute(
    command: SendHeldJudgeProposalCommand,
  ): Promise<ResourceUpdated> {
    try {
      const access = await this.access.forTeam(
        command.teamId,
        command.actor.principal,
      );
      const station = await this.access.stationAt(access, command.stationId);

      if (!access.mayPlan) {
        return forbiddenTo('plan');
      }

      const sent = await this.proposals.sentByAPerson(
        station.stationId,
        ChangeActor.of(command.actor, station.workspaceId),
      );

      return { outcome: 'updated', id: sent.id.value };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
