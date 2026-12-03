import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { WorkingCopyArchive } from '@runs/domain/aggregates/working-copy-archive.aggregate';
import { WorkingCopyArchiveVersionConflictError } from '@runs/domain/exceptions/working-copy-archive-version-conflict.error';
import type { WorkingCopyArchiveRepository } from '@runs/domain/repositories/working-copy-archive.repository';
import type { ArchiveLocation } from '@runs/domain/value-objects/archive-location.vo';
import type { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import { toArchive } from '@runs/infrastructure/persistence/drizzle/mappers/working-copy-archive.mapper';
import { workingCopyArchive } from '@runs/infrastructure/persistence/drizzle/schemas/working-copy-archive.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';

const locationColumns = (location: ArchiveLocation) =>
  location.kind === 'snapshot'
    ? {
        size: null,
        sha256: null,
        snapshotStore: location.store.value,
        snapshotBase: location.base?.value ?? null,
      }
    : {
        size: location.size.bytes,
        sha256: location.digest.sha256,
        snapshotStore: null,
        snapshotBase: null,
      };

@Injectable()
export class DrizzleWorkingCopyArchiveRepository implements WorkingCopyArchiveRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async add(added: WorkingCopyArchive): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.context.db.insert(workingCopyArchive).values({
        id: added.id.value,
        workspaceId: added.workspaceId.value,
        workingCopyKey: added.workingCopyKey.value,
        grantedToRunId: added.grantedTo.runId?.value ?? null,
        grantedToSandboxId: added.grantedTo.sandboxId?.value ?? null,
        ...locationColumns(added.location),
        grantedAt: added.grantedAt,
        completedAt: added.completedAt,
        version: added.version,
      });

      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: WorkingCopyArchive): Promise<void> {
    await this.context.inTransaction(async () => {
      const matching = and(
        eq(workingCopyArchive.id, saved.id.value),
        eq(workingCopyArchive.version, saved.version),
      );
      const written = saved.isDiscarded
        ? await this.context.db
            .delete(workingCopyArchive)
            .where(matching)
            .returning({ id: workingCopyArchive.id })
        : await this.context.db
            .update(workingCopyArchive)
            .set({ completedAt: saved.completedAt, version: saved.version + 1 })
            .where(matching)
            .returning({ id: workingCopyArchive.id });

      if (written.length === 0) {
        throw new WorkingCopyArchiveVersionConflictError(saved.id.value);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  async find(id: WorkingCopyArchiveId): Promise<WorkingCopyArchive | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(workingCopyArchive)
        .where(eq(workingCopyArchive.id, id.value))
        .limit(1),
    );

    return row ? toArchive(row) : null;
  }

  async newestCompleted(
    workspaceId: WorkspaceId,
    workingCopyKey: WorkingCopyKey,
  ): Promise<WorkingCopyArchive | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(workingCopyArchive)
        .where(
          and(
            eq(workingCopyArchive.workspaceId, workspaceId.value),
            eq(workingCopyArchive.workingCopyKey, workingCopyKey.value),
            isNotNull(workingCopyArchive.completedAt),
          ),
        )
        .orderBy(desc(workingCopyArchive.completedAt))
        .limit(1),
    );

    return row ? toArchive(row) : null;
  }

  async completedKeysAmong(
    workspaceId: WorkspaceId,
    keys: readonly WorkingCopyKey[],
  ): Promise<readonly WorkingCopyKey[]> {
    const among = [...new Set(keys.map((each) => each.value))];

    if (among.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .selectDistinct({ key: workingCopyArchive.workingCopyKey })
      .from(workingCopyArchive)
      .where(
        and(
          eq(workingCopyArchive.workspaceId, workspaceId.value),
          inArray(workingCopyArchive.workingCopyKey, among),
          isNotNull(workingCopyArchive.completedAt),
        ),
      );

    return rows.map((row) => WorkingCopyKey.parse(row.key));
  }
}
