import type { PlanRoutineCommand } from '@agents/application/commands/plan-routine.command';
import type {
  RoutinesPort,
  RoutineView,
} from '@agents/application/ports/routines.port';
import type { SeenAgents } from '@agents/application/services/seen-agents.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

/** Plans a routine in the team chat. Null when there is no such agent for this person. */
export class PlanRoutineHandler implements CommandHandlerPort<
  PlanRoutineCommand,
  RoutineView | null
> {
  constructor(
    private readonly agents: SeenAgents,
    private readonly routines: RoutinesPort,
  ) {}

  async execute(command: PlanRoutineCommand): Promise<RoutineView | null> {
    try {
      const seen = await this.agents.actedOnBy(command.agentId, command.userId);

      return (
        seen &&
        (await this.routines.plan({
          agentId: seen.agent.id,
          place: { kind: 'main' },
          title: command.title,
          instruction: command.instruction,
          schedule: command.schedule,
          timezone: command.timezone,
          by: { kind: 'person', userId: UserId.of(command.userId) },
        }))
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
