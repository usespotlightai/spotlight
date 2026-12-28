import type { ArchiveReferenceLocksPort } from '@runs/application/ports/archive-reference-locks.port';
import type {
  ArchiveCursor,
  ArchiveDue,
  ArchiveReferencesPort,
} from '@runs/application/ports/archive-references.port';
import type { SnapshotRemovalsPort } from '@runs/application/ports/snapshot-removals.port';
import type { WorkingCopyArchiveStorePort } from '@runs/application/ports/working-copy-archive-store.port';
import type { ArchiveHolders } from '@runs/application/services/archive-holders.service';
import {
  type ArchiveFacts,
  type HolderState,
  WorkingCopyArchive,
} from '@runs/domain/aggregates/working-copy-archive.aggregate';
import { WorkingCopyArchiveVersionConflictError } from '@runs/domain/exceptions/working-copy-archive-version-conflict.error';
import type { WorkingCopyArchiveRepository } from '@runs/domain/repositories/working-copy-archive.repository';
import type { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

const MAX_AT_ONCE = 50;

// A pass goes on page after page for this long, well inside the job's minute, and the next pass goes on from there.
const PASS_BUDGET_MS = 20_000;

const factsOf = (
  due: ArchiveDue,
  holder: HolderState | null,
): ArchiveFacts => ({
  holder,
  supersededAt: due.supersededAt,
  olderStored: due.olderStored,
  lastStartedFromAt: due.lastStartedFromAt,
  pinned: due.pinned,
});

export class RemoveReleasedArchives {
  readonly name = 'Removing working copy archives no later run will restore';

  private after: ArchiveCursor | null = null;

  constructor(
    private readonly references: ArchiveReferencesPort,
    private readonly locks: ArchiveReferenceLocksPort,
    private readonly holders: ArchiveHolders,
    private readonly archives: WorkingCopyArchiveRepository,
    private readonly store: WorkingCopyArchiveStorePort,
    private readonly snapshots: SnapshotRemovalsPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async processDue(): Promise<void> {
    const now = this.clock.now();
    const cutoffs = WorkingCopyArchive.removalCutoffs(now);

    do {
      const page = await this.references.due(cutoffs, this.after, MAX_AT_ONCE);

      this.after = page.next;
      await this.removeAll(page.due, now);
    } while (
      this.after &&
      this.clock.now().getTime() - now.getTime() < PASS_BUDGET_MS
    );
  }

  private async removeAll(
    due: readonly ArchiveDue[],
    now: Date,
  ): Promise<void> {
    for (const each of due) {
      try {
        const removed = await this.removed(each, now);

        if (removed) {
          await this.removeStored(removed);
        }
      } catch (error) {
        if (!(error instanceof WorkingCopyArchiveVersionConflictError)) {
          this.logger.error({ err: error, archive: each.id.value }, this.name);
        }
      }
    }
  }

  private async removed(
    due: ArchiveDue,
    now: Date,
  ): Promise<WorkingCopyArchive | null> {
    const found = await this.archives.find(due.id);

    if (!found) {
      return null;
    }

    return this.locks.removing(found.workspaceId, async () => {
      const archive = await this.archives.find(due.id);
      const references = await this.references.of(due.id);
      // Read last, not once for the page: a task opened again since then keeps its archive.
      const facts =
        references &&
        factsOf(references, await this.holderOf(references.workingCopyKey));

      if (!archive || !facts || !archive.removableAt(now, facts)) {
        return null;
      }

      const removed = archive.remove(now, facts);
      const { snapshotRemoval } = removed;

      // The removal is queued before the archive goes, in the same transaction, so a snapshot is never left with no
      // archive and no removal.
      if (snapshotRemoval) {
        await this.snapshots.queue(snapshotRemoval);
      }

      await this.archives.save(removed);

      return archive;
    });
  }

  private async holderOf(key: WorkingCopyKey): Promise<HolderState | null> {
    return (await this.holders.stateOf([key])).get(key.value) ?? null;
  }

  private async removeStored(archive: WorkingCopyArchive): Promise<void> {
    if (archive.location.kind !== 'spotlight') {
      return;
    }

    try {
      await this.store.remove(archive);
    } catch (error) {
      this.logger.error(
        {
          err: error,
          archive: archive.id.value,
          workspaceId: archive.workspaceId.value,
        },
        'A removed working copy archive was left behind in storage',
      );
    }
  }
}
