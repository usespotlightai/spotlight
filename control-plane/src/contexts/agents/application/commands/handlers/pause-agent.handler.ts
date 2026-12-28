import type { PauseAgentCommand } from '@agents/application/commands/pause-agent.command';
import type { ChangeAgent } from '@agents/application/services/change-agent.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

export class PauseAgentHandler implements CommandHandlerPort<
  PauseAgentCommand,
  boolean
> {
  constructor(private readonly changing: ChangeAgent) {}

  async execute(command: PauseAgentCommand): Promise<boolean> {
    try {
      return await this.changing.change(
        AgentId.of(command.agentId),
        command.actor,
        (agent, standing, made) => agent.pause(standing, made),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
