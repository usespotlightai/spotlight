import type { ResumeRoutineCommand } from '@agents/application/commands/resume-routine.command';
import type { AgentRoutines } from '@agents/application/services/agent-routines.service';
import type { SeenAgents } from '@agents/application/services/seen-agents.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

/** Nothing happens to a routine that this person may not see. */
export class ResumeRoutineHandler implements CommandHandlerPort<
  ResumeRoutineCommand,
  boolean
> {
  constructor(
    private readonly agents: SeenAgents,
    private readonly routines: AgentRoutines,
  ) {}

  async execute(command: ResumeRoutineCommand): Promise<boolean> {
    try {
      const seen = await this.agents.actedOnBy(command.agentId, command.userId);
      const viewer = UserId.of(command.userId);
      const shown = seen
        ? await this.routines.ofAgent(seen.agent.id, viewer)
        : [];

      if (!seen || !shown.some((each) => each.id === command.routineId)) {
        return false;
      }

      return await this.routines.resume(seen.agent.id, command.routineId);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
