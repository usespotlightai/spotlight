import type {
  StationConfigRuns,
  StationConfigRunsPort,
} from '@insights/application/ports/station-config-runs.port';
import {
  counted,
  countsForItsStation,
  pricedRun,
  ran,
  runCost,
} from '@insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql';
import { runFact } from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, desc, eq, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleStationConfigRuns implements StationConfigRunsPort {
  constructor(private readonly context: DrizzleContext) {}

  async of(
    place: {
      readonly workspaceId: string;
      readonly teamId: string;
      readonly stationId: string;
    },
    fingerprint: string,
    priced: { readonly currency: string; readonly latest: number },
  ): Promise<StationConfigRuns> {
    const atStation = and(
      eq(runFact.workspaceId, place.workspaceId),
      eq(runFact.teamId, place.teamId),
      eq(runFact.stationId, place.stationId),
      ran,
      countsForItsStation,
    );
    const counts = firstOf(
      await this.context.db
        .select({
          onConfig: sql<number>`${counted(sql`${runFact.fingerprint} = ${fingerprint}`)}`,
          onOtherConfigs: sql<number>`${counted(
            sql`${runFact.fingerprint} is not null and ${runFact.fingerprint} <> ${fingerprint}`,
          )}`,
        })
        .from(runFact)
        .where(atStation),
    );
    const costs = await this.context.db
      .select({
        amount: sql<string>`${runCost}`,
        currency: sql<string>`${runFact.harnessCurrency}`,
      })
      .from(runFact)
      .where(
        and(
          atStation,
          eq(runFact.fingerprint, fingerprint),
          pricedRun,
          eq(runFact.harnessCurrency, priced.currency),
        ),
      )
      .orderBy(desc(runFact.endedAt))
      .limit(priced.latest);

    return {
      onConfig: counts?.onConfig ?? 0,
      onOtherConfigs: counts?.onOtherConfigs ?? 0,
      latestCosts: costs.map((each) => ({
        amount: Number(each.amount),
        currency: each.currency,
      })),
    };
  }
}
