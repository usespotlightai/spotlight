import type { OpenAlertStationsPort } from '@insights/application/ports/open-alert-stations.port';
import type { WatchedStation } from '@insights/domain/aggregates/station-alert-state.aggregate';
import {
  stationAlert,
  stationAlertState,
} from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';

@Injectable()
export class DrizzleOpenAlertStations implements OpenAlertStationsPort {
  constructor(private readonly context: DrizzleContext) {}

  async page(
    after: StationId | null,
    most: number,
  ): Promise<readonly WatchedStation[]> {
    const rows = await this.context.db
      .selectDistinct({
        workspaceId: stationAlertState.workspaceId,
        teamId: stationAlertState.teamId,
        lineId: stationAlertState.lineId,
        stationId: stationAlertState.stationId,
      })
      .from(stationAlert)
      .innerJoin(
        stationAlertState,
        eq(stationAlertState.stationId, stationAlert.stationId),
      )
      .where(
        and(
          isNull(stationAlert.resolvedAt),
          after ? gt(stationAlertState.stationId, after.value) : undefined,
        ),
      )
      .orderBy(asc(stationAlertState.stationId))
      .limit(most);

    return rows.map((row) => ({
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      lineId: LineId.of(row.lineId),
      stationId: StationId.of(row.stationId),
    }));
  }
}
