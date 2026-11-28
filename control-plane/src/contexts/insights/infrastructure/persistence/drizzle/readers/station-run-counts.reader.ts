import type {
  RunCountWindow,
  StationRunCountsPort,
} from '@insights/application/ports/station-run-counts.port';
import {
  countsForItsStation,
  counted,
  endedIn,
} from '@insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql';
import { runFact } from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, eq, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleStationRunCounts implements StationRunCountsPort {
  constructor(private readonly context: DrizzleContext) {}

  async between(
    stationId: string,
    windows: readonly RunCountWindow[],
  ): Promise<readonly number[]> {
    if (windows.length === 0) {
      return [];
    }

    const from = new Date(
      Math.min(...windows.map((window) => window.from.getTime())),
    );
    const to = new Date(
      Math.max(...windows.map((window) => window.to.getTime())),
    );
    const row = firstOf(
      await this.context.db
        .select({
          runs: sql<number[]>`array[${sql.join(
            windows.map((window) => counted(endedIn(window.from, window.to))),
            sql`, `,
          )}]`,
        })
        .from(runFact)
        .where(
          and(
            eq(runFact.stationId, stationId),
            countsForItsStation,
            endedIn(from, to),
          ),
        ),
    );

    return row?.runs ?? windows.map(() => 0);
  }
}
