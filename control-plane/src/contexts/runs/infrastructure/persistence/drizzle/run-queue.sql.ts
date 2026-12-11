import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import type {
  ClaimCursor,
  QueuedRuns,
} from '@runs/domain/services/claim-order';
import { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import { LEASED_RUN_STATES } from '@runs/domain/value-objects/run-state';
import type { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import { run } from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import { usageLimitHold } from '@runs/infrastructure/persistence/drizzle/schemas/usage-limit-hold.schema';
import { and, eq, gt, inArray, lt, or, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

export const leasedExclusive = (runs: {
  readonly exclusive: AnyPgColumn;
  readonly state: AnyPgColumn;
}): SQL | undefined =>
  and(eq(runs.exclusive, true), inArray(runs.state, [...LEASED_RUN_STATES]));

export const keyOf = sql`coalesce(${run.workingCopyKey}, '')`;

export const avoidingKeys = (avoiding: readonly WorkingCopyKey[]): SQL =>
  avoiding.length === 0
    ? sql`true`
    : sql`${keyOf} NOT IN (${sql.join(
        avoiding.map((each) => sql`${each.value}`),
        sql`, `,
      )})`;

export const claimedAfter = (after: ClaimCursor): SQL | undefined =>
  or(
    lt(run.priority, after.priority),
    and(
      eq(run.priority, after.priority),
      or(
        gt(run.createdAt, after.createdAt),
        and(eq(run.createdAt, after.createdAt), gt(run.id, after.id)),
      ),
    ),
  );

// Exclusive requesters among these that already hold a leased run.
export const leasedRequestersAmong = async (
  db: DrizzleDatabase,
  requesters: readonly RunRequester[],
): Promise<readonly RunRequester[]> => {
  if (requesters.length === 0) {
    return [];
  }

  const leased = await db
    .selectDistinct({
      requesterOwner: run.requesterOwner,
      requesterKind: run.requesterKind,
      requesterId: run.requesterId,
    })
    .from(run)
    .where(
      and(
        leasedExclusive(run),
        inArray(run.requesterId, [
          ...new Set(requesters.map((each) => each.id)),
        ]),
      ),
    );

  return leased.map((row) =>
    RunRequester.of({
      owner: row.requesterOwner,
      kind: row.requesterKind,
      id: row.requesterId,
      token: null,
      team: null,
    }),
  );
};

export const withLeasedRequesters = async <Waiting>(
  db: DrizzleDatabase,
  waiting: readonly Waiting[],
  exclusiveRequesterOf: (each: Waiting) => RunRequester | null,
): Promise<QueuedRuns<Waiting>> => ({
  waiting,
  leasedRequesters: await leasedRequestersAmong(
    db,
    waiting.flatMap((each) => {
      const requester = exclusiveRequesterOf(each);

      return requester ? [requester] : [];
    }),
  ),
});

// A run waits while its workspace's model account for its harness is held at a usage limit (R11-P3-4).
export const unheldAt = (now: Date): SQL =>
  sql`not exists (select 1 from ${usageLimitHold} where ${usageLimitHold.workspaceId} = ${run.workspaceId} and ${usageLimitHold.harness} = ${run.harness} and ${usageLimitHold.opensAt} > ${now})`;
