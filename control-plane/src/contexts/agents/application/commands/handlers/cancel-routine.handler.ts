import type { CancelRoutineCommand } from '@agents/application/commands/cancel-routine.command';
import type { RoutinesPort } from '@agents/application/ports/routines.port';
import type { SeenAgents } from '@agents/application/services/seen-agents.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

/** Nothing happens to a routine that this person may not see. */
export class CancelRoutineHandler implements CommandHandlerPort<
  CancelRoutineCommand,
  boolean
> {
  constructor(
    private readonly agents: SeenAgents,
    private readonly routines: RoutinesPort,
  ) {}

  async execute(command: CancelRoutineCommand): Promise<boolean> {
    try {
      const seen = await this.agents.actedOnBy(command.agentId, command.userId);
      const viewer = UserId.of(command.userId);
      const shown = seen
        ? await this.routines.ofAgent(seen.agent.id, viewer)
        : [];

      if (!seen || !shown.some((each) => each.id === command.routineId)) {
        return false;
      }

      return await this.routines.cancel({
        agentId: seen.agent.id,
        routineId: command.routineId,
        by: { kind: 'person', userId: viewer },
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
