import type { ResumeAgentCommand } from '@agents/application/commands/resume-agent.command';
import type { ChangeAgent } from '@agents/application/services/change-agent.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

export class ResumeAgentHandler implements CommandHandlerPort<
  ResumeAgentCommand,
  boolean
> {
  constructor(private readonly changing: ChangeAgent) {}

  async execute(command: ResumeAgentCommand): Promise<boolean> {
    try {
      return await this.changing.change(
        AgentId.of(command.agentId),
        command.actor,
        (agent, standing, made) => agent.resume(standing, made),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
