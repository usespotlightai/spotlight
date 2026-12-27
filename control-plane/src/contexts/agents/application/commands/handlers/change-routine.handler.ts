import type { ChangeRoutineCommand } from '@agents/application/commands/change-routine.command';
import type {
  RoutinesPort,
  RoutineView,
} from '@agents/application/ports/routines.port';
import type { SeenAgents } from '@agents/application/services/seen-agents.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

/** Nothing happens to a routine that this person may not see. */
export class ChangeRoutineHandler implements CommandHandlerPort<
  ChangeRoutineCommand,
  RoutineView | null
> {
  constructor(
    private readonly agents: SeenAgents,
    private readonly routines: RoutinesPort,
  ) {}

  async execute(command: ChangeRoutineCommand): Promise<RoutineView | null> {
    try {
      const seen = await this.agents.actedOnBy(command.agentId, command.userId);
      const viewer = UserId.of(command.userId);
      const shown = seen
        ? await this.routines.ofAgent(seen.agent.id, viewer)
        : [];

      if (!seen || !shown.some((each) => each.id === command.routineId)) {
        return null;
      }

      const { title, instruction, schedule, timezone } = command.changes;

      return await this.routines.change({
        agentId: seen.agent.id,
        routineId: command.routineId,
        ...(title !== undefined && { title }),
        ...(instruction !== undefined && { instruction }),
        ...(schedule && { schedule }),
        ...(timezone !== undefined && { timezone }),
        by: { kind: 'person', userId: viewer },
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
