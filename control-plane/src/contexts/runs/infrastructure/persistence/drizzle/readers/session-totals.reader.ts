import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { Money } from '@runs/domain/value-objects/money.vo';
import { SessionTotals } from '@runs/domain/value-objects/session-totals.vo';
import {
  run,
  runSessionTotal,
} from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import { and, asc, desc, eq, inArray, lt } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

const earlier = alias(run, 'earlier');

/** For each run, what the sessions of its chat or task had cost before it started. */
export const sessionTotalsBefore = async (
  db: Pick<DrizzleDatabase, 'selectDistinctOn'>,
  runIds: readonly string[],
): Promise<ReadonlyMap<string, SessionTotals>> => {
  const rows = await db
    .selectDistinctOn([run.id, runSessionTotal.session], {
      runId: run.id,
      session: runSessionTotal.session,
      amount: runSessionTotal.amount,
      currency: runSessionTotal.currency,
    })
    .from(run)
    .innerJoin(
      earlier,
      and(
        eq(earlier.requesterOwner, run.requesterOwner),
        eq(earlier.requesterKind, run.requesterKind),
        eq(earlier.requesterId, run.requesterId),
        lt(earlier.createdAt, run.createdAt),
      ),
    )
    .innerJoin(runSessionTotal, eq(runSessionTotal.runId, earlier.id))
    .where(inArray(run.id, [...runIds]))
    .orderBy(
      asc(run.id),
      asc(runSessionTotal.session),
      desc(earlier.createdAt),
      desc(earlier.id),
    );
  const byRun = new Map<string, Map<string, Money>>();

  for (const row of rows) {
    const totals = byRun.get(row.runId) ?? new Map<string, Money>();

    totals.set(row.session, Money.of(row.amount, row.currency));
    byRun.set(row.runId, totals);
  }

  return new Map(
    [...byRun].map(([runId, totals]) => [runId, SessionTotals.of(totals)]),
  );
};
