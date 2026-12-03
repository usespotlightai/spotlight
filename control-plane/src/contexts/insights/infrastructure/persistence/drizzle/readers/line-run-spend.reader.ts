import type {
  LineRunSpend,
  LineRunSpendPort,
} from '@insights/application/ports/line-run-spend.port';
import {
  endedIn,
  pricedRun,
  runCost,
} from '@insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql';
import { runFact } from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { and, eq, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleLineRunSpend implements LineRunSpendPort {
  constructor(private readonly context: DrizzleContext) {}

  async between(
    lineId: string,
    from: Date,
    to: Date,
  ): Promise<readonly LineRunSpend[]> {
    const rows = await this.context.db
      .select({
        currency: sql<string>`${runFact.harnessCurrency}`,
        amount: sql<string>`sum(${runCost})`,
      })
      .from(runFact)
      .where(and(eq(runFact.lineId, lineId), endedIn(from, to), pricedRun))
      .groupBy(runFact.harnessCurrency);

    return rows.map((each) => ({
      amount: Number(each.amount),
      currency: each.currency,
    }));
  }
}
