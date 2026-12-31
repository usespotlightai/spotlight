import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { ChooseDefaultAgentCommand } from '@lines/application/commands/choose-default-agent.command';
import type { ChosenDefaultAgent } from '@lines/application/dto/chosen-default-agent.dto';
import type { LineRepository } from '@lines/domain/repositories/line.repository';
import { DefaultAgent } from '@lines/domain/value-objects/default-agent.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

/** Lets a person who may configure the workspace choose which agent looks after the tasks of a line. */
export class ChooseDefaultAgentHandler implements CommandHandlerPort<
  ChooseDefaultAgentCommand,
  ChosenDefaultAgent
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly lines: LineRepository,
  ) {}

  async execute(
    command: ChooseDefaultAgentCommand,
  ): Promise<ChosenDefaultAgent> {
    try {
      const teamId = TeamId.of(command.teamId);
      const permissions = await this.access.permissionsInWorkspaceOfTeam(
        teamId,
        command.actor.principal,
      );
      const line = permissions
        ? await this.lines.find(LineId.of(command.lineId))
        : null;

      if (!permissions || !line?.teamId.equals(teamId)) {
        return 'not-found';
      }

      if (!permissions.configures) {
        return 'forbidden';
      }

      const chosen = line.lookedAfterBy(
        command.agent === null ? null : DefaultAgent.of(command.agent),
        ChangeActor.of(command.actor, line.workspaceId),
      );

      if (chosen !== line) {
        await this.lines.save(chosen);
      }

      return 'chosen';
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
