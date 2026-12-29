import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { Money } from '@runs/domain/value-objects/money.vo';
import { SessionTotals } from '@runs/domain/value-objects/session-totals.vo';
import {
  run,
  runSessionTotal,
} from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import { and, asc, eq, exists, inArray, lt, type SQL } from 'drizzle-orm';
import { alias, type PgColumn } from 'drizzle-orm/pg-core';

const asked = alias(run, 'asked');

type RunColumns = Record<
  'requesterOwner' | 'requesterKind' | 'requesterId' | 'createdAt',
  PgColumn
>;

const forTheSame = (one: RunColumns, other: RunColumns): SQL | undefined =>
  and(
    eq(one.requesterOwner, other.requesterOwner),
    eq(one.requesterKind, other.requesterKind),
    eq(one.requesterId, other.requesterId),
  );

export const startedEarlierForTheSame = (
  earlier: RunColumns,
): SQL | undefined =>
  and(forTheSame(earlier, run), lt(earlier.createdAt, run.createdAt));

const requesterOf = (row: {
  readonly requesterOwner: string;
  readonly requesterKind: string;
  readonly requesterId: string;
}): string =>
  JSON.stringify([row.requesterOwner, row.requesterKind, row.requesterId]);

/** For each run, what the sessions of its chat or task had cost before it started. */
export const sessionTotalsBefore = async (
  db: Pick<DrizzleDatabase, 'select'>,
  runIds: readonly string[],
): Promise<ReadonlyMap<string, SessionTotals>> => {
  const requester = {
    requesterOwner: run.requesterOwner,
    requesterKind: run.requesterKind,
    requesterId: run.requesterId,
    createdAt: run.createdAt,
  };
  // One after the other: inside a transaction both share one connection.
  const runs = await db
    .select({ id: run.id, ...requester })
    .from(run)
    .where(inArray(run.id, [...runIds]))
    .orderBy(asc(run.createdAt));
  const totals = await db
    .select({
      ...requester,
      session: runSessionTotal.session,
      amount: runSessionTotal.amount,
      currency: runSessionTotal.currency,
    })
    .from(runSessionTotal)
    .innerJoin(run, eq(run.id, runSessionTotal.runId))
    .where(
      exists(
        db
          .select({ id: asked.id })
          .from(asked)
          .where(and(inArray(asked.id, [...runIds]), forTheSame(asked, run))),
      ),
    )
    .orderBy(asc(run.createdAt), asc(run.id));
  const before = new Map<string, SessionTotals>();
  const bySession = new Map<string, Map<string, Money>>();
  let next = 0;

  // Both are in the order of their start, so each total is taken once.
  for (const each of runs) {
    while (next < totals.length && totals[next].createdAt < each.createdAt) {
      const total = totals[next];
      const of = requesterOf(total);
      const sessions = bySession.get(of) ?? new Map<string, Money>();

      sessions.set(total.session, Money.of(total.amount, total.currency));
      bySession.set(of, sessions);
      next += 1;
    }

    const sessions = bySession.get(requesterOf(each));

    if (sessions) {
      before.set(each.id, SessionTotals.of(sessions));
    }
  }

  return before;
};
