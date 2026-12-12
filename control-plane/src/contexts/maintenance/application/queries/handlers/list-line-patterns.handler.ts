import type { LineMaintenanceDto } from '@maintenance/application/dto/maintenance.dto';
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { ListLinePatternsQuery } from '@maintenance/application/queries/list-line-patterns.query';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { PatternViews } from '@maintenance/application/services/pattern-views.service';
import { NotOnTeamError } from '@maintenance/domain/exceptions/not-on-team.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { maintenanceMeasures } from '@maintenance/domain/services/maintenance-measures';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class ListLinePatternsHandler implements QueryHandlerPort<
  ListLinePatternsQuery,
  LineMaintenanceDto
> {
  constructor(
    private readonly access: MaintenanceAccess,
    private readonly lines: LinesPort,
    private readonly patterns: PatternRepository,
    private readonly views: PatternViews,
  ) {}

  async execute(query: ListLinePatternsQuery): Promise<LineMaintenanceDto> {
    try {
      const teamId = TeamId.of(query.teamId);
      const viewer = await this.access.forTeam(
        teamId,
        UserId.of(query.viewerId),
      );
      const line = await this.lines.line(LineId.of(query.lineId));

      if (
        !line?.teamId.equals(teamId) ||
        !line.workspaceId.equals(viewer.workspaceId)
      ) {
        throw new NotOnTeamError(query.teamId);
      }

      const [patterns, correctionRate, withoutRun] = await Promise.all([
        this.patterns.ofLine(line.id, 'skip'),
        this.views.lineRate(line.stations.map((each) => each.id)),
        this.views.lineWithoutRun(line.id),
      ]);

      return {
        lineId: line.id.value,
        enabled: line.enabled,
        automatic: line.files,
        searches: line.searches,
        maxOpen: line.maxOpen,
        open: patterns.filter((each) => each.holdsSlot).length,
        searchMaxOpen: line.searchMaxOpen,
        station: line.station?.name ?? null,
        needsStation: line.needsStation,
        stationWarning: line.stationWarning,
        stationDelivers: line.stationDelivers,
        correctionRate,
        withoutRun,
        measures: maintenanceMeasures(patterns),
        patterns: await this.views.summaries(patterns),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
