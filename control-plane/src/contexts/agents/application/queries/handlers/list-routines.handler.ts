import type {
  RoutinesPort,
  RoutineView,
} from '@agents/application/ports/routines.port';
import type { ListRoutinesQuery } from '@agents/application/queries/list-routines.query';
import type { SeenAgents } from '@agents/application/services/seen-agents.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class ListRoutinesHandler implements QueryHandlerPort<
  ListRoutinesQuery,
  readonly RoutineView[] | null
> {
  constructor(
    private readonly agents: SeenAgents,
    private readonly routines: RoutinesPort,
  ) {}

  async execute(
    query: ListRoutinesQuery,
  ): Promise<readonly RoutineView[] | null> {
    try {
      const seen = await this.agents.of(query.agentId, query.viewerId);

      return (
        seen &&
        (await this.routines.ofAgent(seen.agent.id, UserId.of(query.viewerId)))
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
