import type { ArchiveRemovalCutoffs } from '@runs/domain/aggregates/working-copy-archive.aggregate';
import type { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import type { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';

export const ARCHIVE_REFERENCES = Symbol('ARCHIVE_REFERENCES');

export interface ArchiveCursor {
  readonly grantedAt: Date;
  readonly id: WorkingCopyArchiveId;
}

export interface ArchiveDue {
  readonly id: WorkingCopyArchiveId;
  readonly workingCopyKey: WorkingCopyKey;
  readonly grantedAt: Date;
  readonly supersededAt: Date | null;
  readonly olderStored: boolean;
  readonly lastStartedFromAt: Date | null;
  readonly pinned: boolean;
}

export interface ArchivesDue {
  readonly due: readonly ArchiveDue[];
  readonly next: ArchiveCursor | null;
}

export interface ArchiveReferencesPort {
  of(id: WorkingCopyArchiveId): Promise<ArchiveDue | null>;

  // A superset of the archives WorkingCopyArchive.removableAt lets go at the cutoffs, provided every deleted holder is
  // recorded through GoneArchiveHoldersPort. An archive whose holder was deleted unrecorded is found only once the
  // release retention since its completion is over, and not while it is pinned or an older archive of the same working
  // copy is stored.
  due(
    cutoffs: ArchiveRemovalCutoffs,
    after: ArchiveCursor | null,
    limit: number,
  ): Promise<ArchivesDue>;
}
