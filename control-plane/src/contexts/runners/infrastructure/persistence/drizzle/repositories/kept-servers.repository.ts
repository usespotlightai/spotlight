import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import { KeptServers } from '@runners/domain/aggregates/kept-servers.aggregate';
import { KeptServersVersionConflictError } from '@runners/domain/exceptions/kept-servers-version-conflict.error';
import type { KeptServersRepository } from '@runners/domain/repositories/kept-servers.repository';
import { KeptServer } from '@runners/domain/value-objects/kept-server.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { keptServers } from '@runners/infrastructure/persistence/drizzle/schemas/runner.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq } from 'drizzle-orm';

type Row = typeof keptServers.$inferSelect;

const toKept = (row: Row): KeptServers =>
  KeptServers.rehydrate({
    workspaceId: WorkspaceId.of(row.workspaceId),
    key: SandboxKey.of(row.sandboxKey),
    servers: row.servers.map((each) => KeptServer.of(each)),
    version: row.version,
  });

const recordsOf = (kept: KeptServers) =>
  kept.servers.map((each) => ({
    port: each.server.port,
    address: each.server.address,
    process: each.server.process,
    command: [...each.server.command.args],
    commandDigest: each.server.command.digest,
    cwd: each.server.cwd,
    title: each.server.title,
    label: each.label,
    sandboxId: each.sandboxId.value,
  }));

const keyed = (workspaceId: WorkspaceId, key: SandboxKey) =>
  and(
    eq(keptServers.workspaceId, workspaceId.value),
    eq(keptServers.sandboxKey, key.value),
  );

@Injectable()
export class DrizzleKeptServersRepository implements KeptServersRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async find(
    workspaceId: WorkspaceId,
    key: SandboxKey,
  ): Promise<KeptServers | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(keptServers)
        .where(keyed(workspaceId, key))
        .limit(1),
    );

    return found ? toKept(found) : null;
  }

  async add(kept: KeptServers): Promise<void> {
    await this.context.inTransaction(async () => {
      try {
        await this.context.db.insert(keptServers).values({
          workspaceId: kept.workspaceId.value,
          sandboxKey: kept.key.value,
          servers: recordsOf(kept),
          version: kept.version,
        });
      } catch (error) {
        if (violates(error, UNIQUE_VIOLATION, 'kept_servers_pkey')) {
          throw new KeptServersVersionConflictError(kept.key.value);
        }

        throw error;
      }

      await this.events.dispatch(kept.pullEvents());
    });
  }

  async save(kept: KeptServers): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .update(keptServers)
        .set({ servers: recordsOf(kept), version: kept.version + 1 })
        .where(
          and(
            keyed(kept.workspaceId, kept.key),
            eq(keptServers.version, kept.version),
          ),
        )
        .returning({ key: keptServers.sandboxKey });

      if (written.length === 0) {
        throw new KeptServersVersionConflictError(kept.key.value);
      }

      await this.events.dispatch(kept.pullEvents());
    });
  }

  async remove(kept: KeptServers): Promise<void> {
    await this.context.inTransaction(async () => {
      const removed = await this.context.db
        .delete(keptServers)
        .where(
          and(
            keyed(kept.workspaceId, kept.key),
            eq(keptServers.version, kept.version),
          ),
        )
        .returning({ key: keptServers.sandboxKey });

      if (removed.length === 0) {
        throw new KeptServersVersionConflictError(kept.key.value);
      }

      await this.events.dispatch(kept.pullEvents());
    });
  }
}
