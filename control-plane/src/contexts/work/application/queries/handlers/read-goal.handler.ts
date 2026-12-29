import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import type { GoalDto } from '@work/application/dto/goal.dto';
import type { ReadGoalQuery } from '@work/application/queries/goal.queries';
import type { GoalViews } from '@work/application/services/goal-views.service';

export class ReadGoalHandler implements QueryHandlerPort<
  ReadGoalQuery,
  GoalDto | null
> {
  constructor(private readonly views: GoalViews) {}

  async execute(query: ReadGoalQuery): Promise<GoalDto | null> {
    try {
      return await this.views.one(query.teamId, query.goalId, query.viewerId);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
