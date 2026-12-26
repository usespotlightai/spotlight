import type { PatternDetailDto } from '@maintenance/application/dto/maintenance.dto';
import type { ReadPatternQuery } from '@maintenance/application/queries/read-pattern.query';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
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
    private readonly access: MaintenanceAccess,
  ) {}

  async execute(query: ReadPatternQuery): Promise<PatternDetailDto> {
    try {
      const { viewer, pattern } = await this.patterns.seen(query);

      return await this.views.detail(
        pattern,
        await this.access.mayFile(pattern.teamId, viewer.by),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
