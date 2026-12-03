import type { StationRunsPlace } from '@insights/application/ports/station-run-usage.port';
import type {
  StationWindowRun,
  StationWindowRunsPort,
  WindowRunsRead,
} from '@insights/application/ports/station-window-runs.port';
import { countsForItsStation } from '@insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql';
import { runFact } from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { and, eq, gt, lte, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleStationWindowRuns implements StationWindowRunsPort {
  constructor(private readonly context: DrizzleContext) {}

  async between(
    place: StationRunsPlace,
    read: WindowRunsRead,
  ): Promise<readonly StationWindowRun[]> {
    return this.context.db
      .select({
        runId: runFact.runId,
        taskId: runFact.taskId,
        beganAt: runFact.beganAt,
        fingerprint: runFact.fingerprint,
        agentFingerprint: runFact.agentFingerprint,
      })
      .from(runFact)
      .where(
        and(
          eq(runFact.workspaceId, place.workspaceId),
          eq(runFact.teamId, place.teamId),
          eq(runFact.stationId, place.stationId),
          gt(runFact.beganAt, read.after),
          lte(runFact.beganAt, read.until),
          countsForItsStation,
        ),
      )
      .orderBy(
        sql`${runFact.beganAt} desc`,
        sql`${runFact.runId} collate "C" desc`,
      )
      .limit(read.count);
  }
}
