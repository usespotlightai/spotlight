import type { PatternMatchDto } from '@maintenance/application/dto/maintenance.dto';
import type { SearchTeamPatternsQuery } from '@maintenance/application/queries/search-team-patterns.query';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const MAX_MATCHES = 10;

const matchOf = (pattern: Pattern): PatternMatchDto => ({
  id: pattern.id.value,
  lineId: pattern.lineId.value,
  summary: pattern.summary,
  state: pattern.state,
});

// The patterns of a team whose summary holds each word of a search, the latest seen first.
// A watching pattern has not surfaced, and no page shows it, so no search finds it.
export class SearchTeamPatternsHandler implements QueryHandlerPort<
  SearchTeamPatternsQuery,
  PatternMatchDto[]
> {
  constructor(
    private readonly access: MaintenanceAccess,
    private readonly patterns: PatternRepository,
  ) {}

  async execute(query: SearchTeamPatternsQuery): Promise<PatternMatchDto[]> {
    try {
      const teamId = TeamId.of(query.teamId);
      const viewer = await this.access.forTeam(
        teamId,
        UserId.of(query.viewerId),
      );
      const search = SearchWords.of(query.search);

      return (await this.patterns.ofTeam(teamId))
        .filter(
          (each) =>
            each.workspaceId.equals(viewer.workspaceId) &&
            each.state !== 'watching' &&
            search.foundIn(each.summary),
        )
        .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
        .slice(0, MAX_MATCHES)
        .map(matchOf);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
