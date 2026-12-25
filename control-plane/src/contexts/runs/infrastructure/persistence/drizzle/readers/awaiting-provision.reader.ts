import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  AwaitingProvisionPort,
  AwaitingQueue,
} from '@runs/application/ports/awaiting-provision.port';
import type {
  AwaitingRun,
  AwaitingRuns,
  ClaimCursor,
} from '@runs/domain/services/claim-order';
import { RunPriority } from '@runs/domain/value-objects/run-priority.vo';
import { RunTags } from '@runs/domain/value-objects/run-tags.vo';
import type { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import {
  avoidingKeys,
  claimedAfter,
  leasedExclusive,
  unheldAt,
  withLeasedRequesters,
} from '@runs/infrastructure/persistence/drizzle/run-queue.sql';
import { RunRequesterPersistence } from '@runs/infrastructure/persistence/drizzle/run-requester.persistence';
import {
  placementFrom,
  storedAs,
} from '@runs/infrastructure/persistence/drizzle/run-row.persistence';
import { run } from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  desc,
  eq,
  isNull,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

const leased = alias(run, 'leased');

const digestOf = (each: SQL) =>
  sql<string>`coalesce(md5(string_agg(distinct ${each}, ',' order by ${each})), '')`;

const awaitingAt = (now: Date) =>
  and(
    eq(run.state, 'queued'),
    isNull(run.reservedFor),
    or(
      isNull(run.nextProvisionAttemptAt),
      lte(run.nextProvisionAttemptAt, now),
    ),
    or(isNull(run.claimableFrom), lte(run.claimableFrom, now)),
    unheldAt(now),
  );

// The tick reads these each second, so they leave out the order, the turn and the outcome. The SQL narrows the rows; ClaimOrder applies the domain rule.
const columns = {
  id: run.id,
  workspaceId: run.workspaceId,
  priority: run.priority,
  createdAt: run.createdAt,
  queuedAt: run.queuedAt,
  state: run.state,
  claimableFrom: run.claimableFrom,
  reservedFor: run.reservedFor,
  provisionAttempts: run.provisionAttempts,
  nextProvisionAttemptAt: run.nextProvisionAttemptAt,
  tags: run.tags,
  placement: run.placement,
  placementImage: run.placementImage,
  workingCopies: run.workingCopies,
  workingCopyStore: run.workingCopyStore,
  harness: run.harness,
  usesSecrets: run.usesSecrets,
  injectsSecrets: run.injectsSecrets,
  exclusive: run.exclusive,
  requesterOwner: run.requesterOwner,
  requesterKind: run.requesterKind,
  requesterId: run.requesterId,
  requesterToken: run.requesterToken,
  teamId: run.teamId,
};

type Row = Pick<typeof run.$inferSelect, keyof typeof columns>;

export const AWAITING_COLUMN_NAMES: readonly string[] = Object.keys(columns);

const toAwaitingRun = (row: Row): AwaitingRun => ({
  id: RunId.of(row.id),
  workspaceId: WorkspaceId.of(row.workspaceId),
  priority: RunPriority.of(row.priority),
  createdAt: row.createdAt,
  queuedAt: row.queuedAt,
  state: row.state,
  claimableFrom: row.claimableFrom,
  reserved: row.reservedFor !== null,
  provisioning: Provisioning.rehydrate(
    row.provisionAttempts,
    row.nextProvisionAttemptAt,
  ),
  tags: storedAs(row.id, () => RunTags.of(row.tags)),
  placement: placementFrom(row),
  harness: HarnessId.of(row.harness),
  usesSecrets: row.usesSecrets,
  injectsSecrets: row.injectsSecrets,
  exclusive: row.exclusive,
  requester: RunRequesterPersistence.fromRow(row),
});

@Injectable()
export class DrizzleAwaitingProvision implements AwaitingProvisionPort {
  constructor(private readonly context: DrizzleContext) {}

  async awaiting(
    workspaceId: WorkspaceId,
    now: Date,
    page: {
      readonly after: ClaimCursor | null;
      readonly max: number;
      readonly avoiding: readonly WorkingCopyKey[];
    },
  ): Promise<AwaitingRuns> {
    const rows = await this.context.db
      .select(columns)
      .from(run)
      .where(
        and(
          eq(run.workspaceId, workspaceId.value),
          awaitingAt(now),
          avoidingKeys(page.avoiding),
          page.after ? claimedAfter(page.after) : undefined,
        ),
      )
      .orderBy(desc(run.priority), asc(run.createdAt), asc(run.id))
      .limit(page.max);
    return withLeasedRequesters(
      this.context.db,
      rows.map(toAwaitingRun),
      (each) => (each.exclusive ? each.requester : null),
    );
  }

  async queuesAwaiting(now: Date): Promise<readonly AwaitingQueue[]> {
    const rows = await this.context.db
      .select({
        workspaceId: run.workspaceId,
        runs: digestOf(sql`${run.id} || ':' || ${run.version}`),
        leasedRequesters: digestOf(
          sql`${leased.requesterOwner} || '/' || ${leased.requesterKind} || '/' || ${leased.requesterId}`,
        ),
      })
      .from(run)
      .leftJoin(
        leased,
        and(
          eq(run.exclusive, true),
          eq(leased.requesterOwner, run.requesterOwner),
          eq(leased.requesterKind, run.requesterKind),
          eq(leased.requesterId, run.requesterId),
          leasedExclusive(leased),
        ),
      )
      .where(awaitingAt(now))
      .groupBy(run.workspaceId);

    return rows.map((row) => ({
      workspaceId: WorkspaceId.of(row.workspaceId),
      fingerprint: { runs: row.runs, leasedRequesters: row.leasedRequesters },
    }));
  }
}
