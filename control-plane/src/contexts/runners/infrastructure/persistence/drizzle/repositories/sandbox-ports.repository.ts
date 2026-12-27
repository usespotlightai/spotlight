import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import { SandboxPorts } from '@runners/domain/aggregates/sandbox-ports.aggregate';
import { SandboxPortsVersionConflictError } from '@runners/domain/exceptions/sandbox-ports-version-conflict.error';
import type { SandboxPortsRepository } from '@runners/domain/repositories/sandbox-ports.repository';
import { ListeningPort } from '@runners/domain/value-objects/listening-port.vo';
import { sandboxPorts } from '@runners/infrastructure/persistence/drizzle/schemas/runner.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq } from 'drizzle-orm';

type Row = typeof sandboxPorts.$inferSelect;

const toPorts = (row: Row): SandboxPorts =>
  SandboxPorts.rehydrate({
    sandboxId: SandboxId.of(row.sandboxId),
    workspaceId: WorkspaceId.of(row.workspaceId),
    ports: row.ports.map((each) => ListeningPort.of(each)),
    version: row.version,
  });

const columnsOf = (ports: SandboxPorts) => ({
  workspaceId: ports.workspaceId.value,
  ports: ports.ports.map((each) => ({
    port: each.port,
    address: each.address,
    process: each.process,
    command: [...each.command.args],
    commandDigest: each.command.digest,
    cwd: each.cwd,
    title: each.title,
  })),
});

@Injectable()
export class DrizzleSandboxPortsRepository implements SandboxPortsRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async find(sandboxId: SandboxId): Promise<SandboxPorts | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(sandboxPorts)
        .where(eq(sandboxPorts.sandboxId, sandboxId.value))
        .limit(1),
    );

    return found ? toPorts(found) : null;
  }

  async add(ports: SandboxPorts): Promise<void> {
    await this.context.inTransaction(async () => {
      try {
        await this.context.db.insert(sandboxPorts).values({
          sandboxId: ports.sandboxId.value,
          ...columnsOf(ports),
          version: ports.version,
        });
      } catch (error) {
        if (violates(error, UNIQUE_VIOLATION, 'sandbox_ports_pkey')) {
          throw new SandboxPortsVersionConflictError(ports.sandboxId.value);
        }

        throw error;
      }

      await this.events.dispatch(ports.pullEvents());
    });
  }

  async save(ports: SandboxPorts): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .update(sandboxPorts)
        .set({ ...columnsOf(ports), version: ports.version + 1 })
        .where(
          and(
            eq(sandboxPorts.sandboxId, ports.sandboxId.value),
            eq(sandboxPorts.version, ports.version),
          ),
        )
        .returning({ id: sandboxPorts.sandboxId });

      if (written.length === 0) {
        throw new SandboxPortsVersionConflictError(ports.sandboxId.value);
      }

      await this.events.dispatch(ports.pullEvents());
    });
  }

  async remove(ports: SandboxPorts): Promise<void> {
    const removed = await this.context.db
      .delete(sandboxPorts)
      .where(
        and(
          eq(sandboxPorts.sandboxId, ports.sandboxId.value),
          eq(sandboxPorts.version, ports.version),
        ),
      )
      .returning({ id: sandboxPorts.sandboxId });

    if (removed.length === 0) {
      throw new SandboxPortsVersionConflictError(ports.sandboxId.value);
    }
  }
}
