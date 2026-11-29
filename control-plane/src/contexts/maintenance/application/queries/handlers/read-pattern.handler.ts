import type { PatternDetailDto } from '@maintenance/application/dto/maintenance.dto';
import type { ReadPatternQuery } from '@maintenance/application/queries/read-pattern.query';
import type { PatternViews } from '@maintenance/application/services/pattern-views.service';
import type { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadPatternHandler implements QueryHandlerPort<
  ReadPatternQuery,
  PatternDetailDto
> {
  constructor(
    private readonly patterns: TeamPatterns,
    private readonly views: PatternViews,
  ) {}

  async execute(query: ReadPatternQuery): Promise<PatternDetailDto> {
    try {
      const { pattern } = await this.patterns.seen(query);

      return await this.views.detail(pattern);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
