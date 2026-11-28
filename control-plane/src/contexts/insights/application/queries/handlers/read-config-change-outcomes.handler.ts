import {
  configChangeOutcomeDtoOf,
  type InsightsConfigChangeOutcomesDto,
} from '@insights/application/dto/config-change-outcomes.dto';
import { periodOf } from '@insights/application/dto/insights.dto';
import type { ReadConfigChangeOutcomesQuery } from '@insights/application/queries/read-config-change-outcomes.query';
import {
  type TeamScopes,
  windowOf,
} from '@insights/application/services/team-scopes.service';
import type { ConfigChangeOutcomeRepository } from '@insights/domain/repositories/config-change-outcome.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadConfigChangeOutcomesHandler implements QueryHandlerPort<
  ReadConfigChangeOutcomesQuery,
  InsightsConfigChangeOutcomesDto
> {
  constructor(
    private readonly scopes: TeamScopes,
    private readonly outcomes: ConfigChangeOutcomeRepository,
  ) {}

  async execute(
    query: ReadConfigChangeOutcomesQuery,
  ): Promise<InsightsConfigChangeOutcomesDto> {
    try {
      const { access, period } = await this.scopes.scope(
        query.teamId,
        query.principal,
        query.period,
      );
      const outcomes = await this.outcomes.tookEffectWithin(
        windowOf(access, period.current),
      );

      return {
        period: periodOf(period),
        outcomes: outcomes.map(configChangeOutcomeDtoOf),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
