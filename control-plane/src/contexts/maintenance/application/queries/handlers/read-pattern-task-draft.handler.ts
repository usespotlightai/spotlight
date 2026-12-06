import type { PatternTaskDraftDto } from '@maintenance/application/dto/maintenance.dto';
import type { ReadPatternTaskDraftQuery } from '@maintenance/application/queries/read-pattern-task-draft.query';
import type { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import type { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadPatternTaskDraftHandler implements QueryHandlerPort<
  ReadPatternTaskDraftQuery,
  PatternTaskDraftDto
> {
  constructor(
    private readonly patterns: TeamPatterns,
    private readonly filing: PatternFiling,
  ) {}

  async execute(
    query: ReadPatternTaskDraftQuery,
  ): Promise<PatternTaskDraftDto> {
    try {
      const { pattern } = await this.patterns.seen(query);
      const draft = await this.filing.draft(pattern.id);

      return {
        title: draft.title,
        description: draft.description,
        stationId: draft.station?.id.value ?? null,
        stations: draft.stations.map((each) => ({
          id: each.id.value,
          name: each.name,
          delivers: each.delivers,
          note: each.deliveryNote,
        })),
        addressed: draft.addressed,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
