import { WorkingCopyArchive } from '@runs/domain/aggregates/working-copy-archive.aggregate';
import { ArchiveDigest } from '@runs/domain/value-objects/archive-digest.vo';
import { ArchiveGrantee } from '@runs/domain/value-objects/archive-grantee.vo';
import {
  type ArchiveLocation,
  StoreSnapshot,
  SpotlightStorage,
} from '@runs/domain/value-objects/archive-location.vo';
import { ArchiveSize } from '@runs/domain/value-objects/archive-size.vo';
import { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import type { workingCopyArchive } from '@runs/infrastructure/persistence/drizzle/schemas/working-copy-archive.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type Row = typeof workingCopyArchive.$inferSelect;

const granteeOf = (row: Row): ArchiveGrantee => {
  if (nonEmpty(row.grantedToRunId)) {
    return ArchiveGrantee.run(RunId.of(row.grantedToRunId));
  }

  if (nonEmpty(row.grantedToSandboxId)) {
    return ArchiveGrantee.sandbox(SandboxId.of(row.grantedToSandboxId));
  }

  throw new InconsistentStateError(
    'working copy archive',
    `was granted to neither a run nor a sandbox (${row.id})`,
  );
};

const locationOf = (row: Row): ArchiveLocation => {
  if (row.snapshotStore !== null) {
    return StoreSnapshot.of(
      WorkingCopyStoreName.of(row.snapshotStore),
      row.snapshotBase === null ? null : SnapshotName.of(row.snapshotBase),
    );
  }

  if (row.size === null || row.sha256 === null) {
    throw new InconsistentStateError(
      'working copy archive',
      `is kept neither in Spotlight's storage nor in a store of the hosts (${row.id})`,
    );
  }

  return SpotlightStorage.of(
    ArchiveSize.of(row.size),
    ArchiveDigest.of(row.sha256),
  );
};

export const toArchive = (row: Row): WorkingCopyArchive =>
  WorkingCopyArchive.rehydrate({
    id: WorkingCopyArchiveId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    workingCopyKey: WorkingCopyKey.parse(row.workingCopyKey),
    grantedTo: granteeOf(row),
    location: locationOf(row),
    grantedAt: row.grantedAt,
    stage:
      row.completedAt === null
        ? { kind: 'granted' }
        : { kind: 'completed', at: row.completedAt },
    version: row.version,
  });
