import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import type { GoalDto } from '@work/application/dto/goal.dto';
import type { ListGoalsQuery } from '@work/application/queries/goal.queries';
import type { GoalViews } from '@work/application/services/goal-views.service';

export class ListGoalsHandler implements QueryHandlerPort<
  ListGoalsQuery,
  GoalDto[]
> {
  constructor(private readonly views: GoalViews) {}

  async execute(query: ListGoalsQuery): Promise<GoalDto[]> {
    try {
      return await this.views.ofTeam(query.teamId, query.viewerId);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
