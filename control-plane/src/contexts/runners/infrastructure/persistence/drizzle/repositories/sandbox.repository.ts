import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import { BaseAlreadyBuildingError } from '@runners/domain/exceptions/base-already-building.error';
import { SandboxKeyTakenError } from '@runners/domain/exceptions/sandbox-key-taken.error';
import { SandboxVersionConflictError } from '@runners/domain/exceptions/sandbox-version-conflict.error';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import type { BaseBuild } from '@runners/domain/value-objects/base-build.vo';
import type { HostId } from '@runners/domain/value-objects/host-id.vo';
import type { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import type { WarmPart } from '@runners/domain/value-objects/warm-part.vo';
import { toSandbox } from '@runners/infrastructure/persistence/drizzle/mappers/sandbox.mapper';
import {
  type SandboxBaseRecord,
  type SandboxLeaseRecord,
  type SandboxWarmRecord,
  sandbox,
} from '@runners/infrastructure/persistence/drizzle/schemas/runner.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import type {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, gte, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';

const warmRecordOf = (warm: WarmPart | null): SandboxWarmRecord | null =>
  warm
    ? {
        lineId: warm.lineId.value,
        labelGroups: warm.placement.labelGroups,
        image: warm.image?.value ?? null,
        workingCopies: warm.placement.workingCopies.toParts(),
        checkouts: warm.checkouts.map((each) => ({
          path: each.path,
          setup: each.setup,
        })),
        fingerprint: warm.fingerprint,
      }
    : null;

const baseRecordOf = (base: BaseBuild | null): SandboxBaseRecord | null =>
  base
    ? {
        name: base.name.value,
        from: base.from?.value ?? null,
        store: base.store.value,
        requester: { kind: base.requester.kind, id: base.requester.id },
        state: base.state,
        error: base.error,
        timings: base.timings.toParts(),
        endedAt: base.endedAt?.toISOString() ?? null,
      }
    : null;

const columnsOf = (saved: Sandbox) => ({
  key: saved.key?.value ?? null,
  hostId: saved.hostId?.value ?? null,
  poolId: saved.source?.poolId?.value ?? null,
  trustId: saved.source?.trustId?.value ?? null,
  tokenHash: saved.tokenHash?.value ?? null,
  startedAt: saved.startedAt,
  state: saved.current,
  leases: saved.leases.map((each): SandboxLeaseRecord => ({
    kind: each.holder.kind,
    holder: each.holder.id,
    ...(each.holder.forwarded === null
      ? {}
      : {
          person: each.holder.forwarded.person,
          port: each.holder.forwarded.port,
        }),
    renewedAt: each.renewedAt.toISOString(),
    ...(each.attempt === null ? {} : { attempt: each.attempt }),
  })),
  idleSince: saved.idleSince,
  goneAt: saved.goneAt,
  warm: warmRecordOf(saved.warm),
  base: baseRecordOf(saved.base),
  retiring: saved.isRetiring,
});

@Injectable()
export class DrizzleSandboxRepository implements SandboxRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async add(added: Sandbox): Promise<void> {
    await this.context.inTransaction(async () => {
      try {
        await this.context.db.insert(sandbox).values({
          id: added.id.value,
          workspaceId: added.workspaceId.value,
          ...columnsOf(added),
          version: added.version,
        });
      } catch (error) {
        if (
          violates(error, UNIQUE_VIOLATION, 'sandbox_pkey') ||
          violates(error, UNIQUE_VIOLATION, 'sandbox_open_key_idx')
        ) {
          throw new SandboxVersionConflictError(added.id.value);
        }

        if (
          added.base &&
          violates(error, UNIQUE_VIOLATION, 'sandbox_base_building_idx')
        ) {
          throw new BaseAlreadyBuildingError(added.base.name.value);
        }

        throw error;
      }

      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: Sandbox): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context
        .inSavepoint(() =>
          this.context.db
            .update(sandbox)
            .set({ ...columnsOf(saved), version: saved.version + 1 })
            .where(
              and(
                eq(sandbox.id, saved.id.value),
                eq(sandbox.version, saved.version),
              ),
            )
            .returning({ id: sandbox.id }),
        )
        .catch((error: unknown) => {
          if (violates(error, UNIQUE_VIOLATION, 'sandbox_open_key_idx')) {
            throw new SandboxKeyTakenError(saved.id.value);
          }

          throw error;
        });

      if (written.length === 0) {
        throw new SandboxVersionConflictError(saved.id.value);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  async find(id: SandboxId): Promise<Sandbox | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(sandbox)
        .where(eq(sandbox.id, id.value))
        .limit(1),
    );

    return found ? toSandbox(found) : null;
  }

  async openFor(
    workspaceId: WorkspaceId,
    key: SandboxKey,
  ): Promise<Sandbox | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(sandbox)
        .where(
          and(
            eq(sandbox.workspaceId, workspaceId.value),
            eq(sandbox.key, key.value),
            eq(sandbox.state, 'open'),
          ),
        )
        .limit(1),
    );

    return found ? toSandbox(found) : null;
  }

  async liveByTokenHash(hash: TokenHash): Promise<Sandbox | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(sandbox)
        .where(
          and(eq(sandbox.tokenHash, hash.value), ne(sandbox.state, 'gone')),
        )
        .limit(1),
    );

    return found ? toSandbox(found) : null;
  }

  async requestedIn(
    workspaceId: WorkspaceId,
    limit: number,
  ): Promise<readonly Sandbox[]> {
    const rows = await this.context.db
      .select()
      .from(sandbox)
      .where(
        and(
          eq(sandbox.workspaceId, workspaceId.value),
          isNull(sandbox.hostId),
          isNotNull(sandbox.key),
          eq(sandbox.state, 'open'),
        ),
      )
      .orderBy(sandbox.startedAt, sandbox.id)
      .limit(limit);

    return rows.map(toSandbox);
  }

  async liveOn(hostId: HostId): Promise<readonly Sandbox[]> {
    const rows = await this.context.db
      .select()
      .from(sandbox)
      .where(and(eq(sandbox.hostId, hostId.value), ne(sandbox.state, 'gone')));

    return rows.map(toSandbox);
  }

  async openWarm(): Promise<readonly Sandbox[]> {
    const rows = await this.context.db
      .select()
      .from(sandbox)
      .where(and(isNotNull(sandbox.warm), eq(sandbox.state, 'open')))
      .orderBy(sandbox.startedAt, sandbox.id);

    return rows.map(toSandbox);
  }

  async openWarmIn(workspaceId: WorkspaceId): Promise<readonly Sandbox[]> {
    const rows = await this.context.db
      .select()
      .from(sandbox)
      .where(
        and(
          eq(sandbox.workspaceId, workspaceId.value),
          isNotNull(sandbox.warm),
          eq(sandbox.state, 'open'),
        ),
      )
      .orderBy(sandbox.startedAt, sandbox.id);

    return rows.map(toSandbox);
  }

  async buildingBasesIn(workspaceId: WorkspaceId): Promise<readonly Sandbox[]> {
    const rows = await this.context.db
      .select()
      .from(sandbox)
      .where(
        and(
          eq(sandbox.workspaceId, workspaceId.value),
          sql`${sandbox.base}->>'state' = 'building'`,
        ),
      );

    return rows.map(toSandbox);
  }

  async basesNamedIn(
    workspaceId: WorkspaceId,
    name: SnapshotName,
    store: WorkingCopyStoreName,
  ): Promise<readonly Sandbox[]> {
    const rows = await this.context.db
      .select()
      .from(sandbox)
      .where(
        and(
          eq(sandbox.workspaceId, workspaceId.value),
          sql`${sandbox.base}->>'store' = ${store.value}`,
          sql`${sandbox.base}->>'name' = ${name.value}`,
        ),
      );

    return rows.map(toSandbox);
  }

  async lostWarmSince(cutoff: Date): Promise<readonly Sandbox[]> {
    const rows = await this.context.db
      .select()
      .from(sandbox)
      .where(
        and(
          isNotNull(sandbox.warm),
          eq(sandbox.state, 'gone'),
          gte(sandbox.goneAt, cutoff),
        ),
      );

    return rows.map(toSandbox);
  }

  async holdingRun(runId: RunId): Promise<readonly Sandbox[]> {
    const rows = await this.context.db
      .select()
      .from(sandbox)
      .where(
        and(
          ne(sandbox.state, 'gone'),
          sql`${sandbox.leases} @> ${JSON.stringify([{ kind: 'run', holder: runId.value }])}::jsonb`,
        ),
      );

    return rows.map(toSandbox);
  }

  async idleSince(cutoff: Date): Promise<readonly Sandbox[]> {
    const rows = await this.context.db
      .select()
      .from(sandbox)
      .where(
        and(
          eq(sandbox.state, 'open'),
          isNotNull(sandbox.idleSince),
          lte(sandbox.idleSince, cutoff),
        ),
      );

    return rows.map(toSandbox);
  }

  async retiring(): Promise<readonly Sandbox[]> {
    const rows = await this.context.db
      .select()
      .from(sandbox)
      .where(and(eq(sandbox.state, 'open'), eq(sandbox.retiring, true)));

    return rows.map(toSandbox);
  }

  async withArchiveLeaseRenewedBefore(
    cutoff: Date,
  ): Promise<readonly Sandbox[]> {
    const rows = await this.context.db
      .select()
      .from(sandbox)
      .where(
        and(
          ne(sandbox.state, 'gone'),
          sql`exists (select 1 from jsonb_array_elements(${sandbox.leases}) as lease where lease->>'kind' = 'archive' and (lease->>'renewedAt')::timestamptz <= ${cutoff.toISOString()}::timestamptz)`,
        ),
      );

    return rows.map(toSandbox);
  }

  async purgeGoneBefore(cutoff: Date, max: number): Promise<number> {
    // Deliberate exception: this purge skips the Sandbox aggregate, because loading a row that breaks its invariants stopped all clean-up (R7-3).
    const expired = await this.context.db
      .select({ id: sandbox.id, version: sandbox.version })
      .from(sandbox)
      .where(and(eq(sandbox.state, 'gone'), lte(sandbox.goneAt, cutoff)))
      .limit(max);

    if (expired.length === 0) {
      return 0;
    }

    const removed = await this.context.db
      .delete(sandbox)
      .where(
        or(
          ...expired.map((each) =>
            and(eq(sandbox.id, each.id), eq(sandbox.version, each.version)),
          ),
        ),
      )
      .returning({ id: sandbox.id });

    return removed.length;
  }

  async remove(removed: Sandbox): Promise<void> {
    await this.context.inTransaction(async () => {
      const gone = await this.context.db
        .delete(sandbox)
        .where(
          and(
            eq(sandbox.id, removed.id.value),
            eq(sandbox.version, removed.version),
          ),
        )
        .returning({ id: sandbox.id });

      if (gone.length === 0) {
        throw new SandboxVersionConflictError(removed.id.value);
      }

      await this.events.dispatch(removed.pullEvents());
    });
  }
}
