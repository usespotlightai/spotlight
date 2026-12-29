export const ARCHIVE_HOLDERS = Symbol('ARCHIVE_HOLDERS');

export interface HeldWorkingCopy {
  readonly released: boolean;
  readonly changedAt: Date;
}

// A source that deletes a holder also tells GoneArchiveHoldersPort. Otherwise the removal job finds its archives only
// once the release retention since their completion is over, and not while they are pinned or an older archive of the
// same working copy is stored.
export interface ArchiveHolderSource {
  readonly owner: string;

  heldOf(
    names: readonly string[],
  ): Promise<ReadonlyMap<string, HeldWorkingCopy>>;
}

export interface ArchiveHoldersPort {
  register(source: ArchiveHolderSource): void;
}
