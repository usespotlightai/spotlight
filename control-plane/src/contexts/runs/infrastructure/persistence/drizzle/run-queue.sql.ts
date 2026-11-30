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

// A run whose harness in its workspace has no usage limit still in force: until the limit resets, it would only hit it again. Both the claim and the provision tick skip a held run.
export const notHeldForUsageLimitAt = (now: Date): SQL =>
  sql`not exists (select 1 from ${usageLimitHold} where ${usageLimitHold.workspaceId} = ${run.workspaceId} and ${usageLimitHold.harness} = ${run.harness} and ${usageLimitHold.resetsAt} > ${now.toISOString()}::timestamptz)`;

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
        eq(run.exclusive, true),
        inArray(run.state, [...LEASED_RUN_STATES]),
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
