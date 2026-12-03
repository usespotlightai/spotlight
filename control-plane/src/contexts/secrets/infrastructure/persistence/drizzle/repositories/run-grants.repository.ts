import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { RunGrants } from '@secrets/domain/aggregates/run-grants.aggregate';
import { RunGrantsVersionConflictError } from '@secrets/domain/exceptions/run-grants-version-conflict.error';
import type { RunGrantsRepository } from '@secrets/domain/repositories/run-grants.repository';
import { BoundHost } from '@secrets/domain/value-objects/bound-host.vo';
import { EgressId } from '@secrets/domain/value-objects/egress-id.vo';
import { Recipient } from '@secrets/domain/value-objects/recipient.vo';
import { RunLease } from '@secrets/domain/value-objects/run-lease.vo';
import { SecretFetcher } from '@secrets/domain/value-objects/secret-fetcher.vo';
import { SecretGrant } from '@secrets/domain/value-objects/secret-grant.vo';
import { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import { runGrantsStageOf } from '@secrets/infrastructure/persistence/drizzle/mappers/run-grants-stage.mapper';
import {
  runGrants,
  secretGrant,
} from '@secrets/infrastructure/persistence/drizzle/schemas/secret.schema';
import type { DomainEventDispatcher } from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, gt, inArray, lte, type SQL } from 'drizzle-orm';

type RunGrantsRow = typeof runGrants.$inferSelect;

export class DrizzleRunGrants implements RunGrantsRepository {
  constructor(
    private readonly context: DrizzleContext,
    private readonly events: DomainEventDispatcher,
  ) {}

  async find(runId: RunId): Promise<RunGrants | null> {
    const found = firstOf(
      await this.loaded(eq(runGrants.runId, runId.value), 1),
    );

    return found ?? null;
  }

  async runsIn(workspaceId: WorkspaceId): Promise<readonly RunId[]> {
    const rows = await this.context.db
      .select({ runId: runGrants.runId })
      .from(runGrants)
      .where(eq(runGrants.workspaceId, workspaceId.value))
      .orderBy(asc(runGrants.runId));

    return rows.map((each) => RunId.of(each.runId));
  }

  async endedBy(
    at: Date,
    after: RunId | null,
    max: number,
  ): Promise<readonly RunId[]> {
    const ended = await this.context.db
      .select({ runId: runGrants.runId })
      .from(runGrants)
      .where(
        and(
          lte(runGrants.endedAt, at),
          after ? gt(runGrants.runId, after.value) : undefined,
        ),
      )
      .orderBy(asc(runGrants.runId))
      .limit(max);

    return ended.map((each) => RunId.of(each.runId));
  }

  async save(grants: RunGrants): Promise<void> {
    await this.context.inTransaction(async () => {
      if (grants.isDiscarded) {
        await this.deleted(grants);
      } else {
        await this.stored(grants);
        await this.grantsStored(grants);
      }

      await this.events.dispatch(grants.pullEvents());
    });
  }

  private async loaded(
    where: SQL | undefined,
    max?: number,
  ): Promise<RunGrants[]> {
    const selected = this.context.db
      .select()
      .from(runGrants)
      .where(where)
      .orderBy(asc(runGrants.runId));
    const rows = await (max === undefined ? selected : selected.limit(max));

    if (rows.length === 0) {
      return [];
    }

    const granted = await this.context.db
      .select()
      .from(secretGrant)
      .where(
        inArray(
          secretGrant.runId,
          rows.map((row) => row.runId),
        ),
      );

    return rows.map((row) =>
      toGrants(
        row,
        granted.filter((each) => each.runId === row.runId),
      ),
    );
  }

  private async deleted(grants: RunGrants): Promise<void> {
    const rows = await this.context.db
      .delete(runGrants)
      .where(
        and(
          eq(runGrants.runId, grants.runId.value),
          eq(runGrants.version, grants.version),
        ),
      )
      .returning({ runId: runGrants.runId });

    if (rows.length === 0) {
      throw new RunGrantsVersionConflictError(grants.runId.value);
    }
  }

  private async stored(grants: RunGrants): Promise<void> {
    const fields = {
      attempt: grants.lease.attempt,
      recipient: grants.recipient?.key ?? null,
      fetchedByEgressId: grants.fetcher?.sharedEgress?.value ?? null,
      leaseLost: grants.isLeaseLost,
      endedAt: grants.endedAt,
    };

    const touched = grants.isNew
      ? await this.context.db
          .insert(runGrants)
          .values({
            runId: grants.runId.value,
            workspaceId: grants.workspaceId.value,
            version: grants.version,
            ...fields,
          })
          .onConflictDoNothing({ target: runGrants.runId })
          .returning({ runId: runGrants.runId })
      : await this.context.db
          .update(runGrants)
          .set({ ...fields, version: grants.version + 1 })
          .where(
            and(
              eq(runGrants.runId, grants.runId.value),
              eq(runGrants.version, grants.version),
            ),
          )
          .returning({ runId: runGrants.runId });

    if (touched.length === 0) {
      throw new RunGrantsVersionConflictError(grants.runId.value);
    }
  }

  private async grantsStored(grants: RunGrants): Promise<void> {
    const wanted = grants.grants.map((each) => ({
      secretId: each.secretId.value,
      host: each.host.value,
    }));
    const existing = await this.context.db
      .select({ secretId: secretGrant.secretId, host: secretGrant.host })
      .from(secretGrant)
      .where(eq(secretGrant.runId, grants.runId.value));
    const wantedKeys = new Set(wanted.map(keyOf));
    const existingKeys = new Set(existing.map(keyOf));

    for (const gone of existing.filter(
      (each) => !wantedKeys.has(keyOf(each)),
    )) {
      await this.context.db
        .delete(secretGrant)
        .where(
          and(
            eq(secretGrant.runId, grants.runId.value),
            eq(secretGrant.secretId, gone.secretId),
            eq(secretGrant.host, gone.host),
          ),
        );
    }

    const fresh = wanted.filter((each) => !existingKeys.has(keyOf(each)));

    if (fresh.length > 0) {
      await this.context.db
        .insert(secretGrant)
        .values(fresh.map((each) => ({ runId: grants.runId.value, ...each })));
    }
  }
}

interface GrantRow {
  readonly secretId: string;
  readonly host: string;
}

const keyOf = (grant: GrantRow): string =>
  JSON.stringify([grant.secretId, grant.host]);

const toGrants = (
  row: RunGrantsRow,
  granted: readonly GrantRow[],
): RunGrants => {
  const runId = RunId.of(row.runId);
  const workspaceId = WorkspaceId.of(row.workspaceId);

  const grants = granted.map((each) =>
    SecretGrant.of({
      runId,
      workspaceId,
      secretId: SecretId.of(each.secretId),
      host: BoundHost.of(each.host),
    }),
  );

  const fetcher =
    row.recipient === null
      ? null
      : SecretFetcher.of(
          Recipient.of(row.recipient),
          row.fetchedByEgressId === null
            ? null
            : EgressId.of(row.fetchedByEgressId),
        );

  return RunGrants.rehydrate({
    lease: RunLease.of(runId, row.attempt),
    workspaceId,
    stage: runGrantsStageOf(row, grants, fetcher),
    version: row.version,
  });
};
