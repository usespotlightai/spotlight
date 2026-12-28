import type { DeleteAgentCommand } from '@agents/application/commands/delete-agent.command';
import type { ChangeAgent } from '@agents/application/services/change-agent.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

export class DeleteAgentHandler implements CommandHandlerPort<
  DeleteAgentCommand,
  boolean
> {
  constructor(private readonly changing: ChangeAgent) {}

  async execute(command: DeleteAgentCommand): Promise<boolean> {
    try {
      return await this.changing.change(
        AgentId.of(command.agentId),
        command.actor,
        (agent, standing, made) => agent.delete(standing, made),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
