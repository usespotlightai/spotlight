import {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';

const snapshotOf = (name: string | null | undefined): SnapshotName | null =>
  name === null || name === undefined ? null : SnapshotName.of(name);

// Where the hosts of a pull pool or trust keep the working copies of runs: a store that each host's working copy hook
// reaches. Without one, Spotlight keeps them as archives in its own storage. The hook holds whatever credentials the
// store needs; Spotlight keeps only the store's name and the name of its base snapshot.
// formerBase is the base that base replaced in the same store: a working copy opened before the change, or by a host
// that had not yet heard of it, still descends from it.
export class WorkingCopyStore {
  private constructor(
    readonly store: WorkingCopyStoreName,
    readonly base: SnapshotName | null,
    readonly formerBase: SnapshotName | null,
  ) {}

  static of(input: {
    store: string;
    base?: string | null;
    formerBase?: string | null;
  }): WorkingCopyStore {
    return new WorkingCopyStore(
      WorkingCopyStoreName.of(input.store),
      snapshotOf(input.base),
      snapshotOf(input.formerBase),
    );
  }

  // This store as it follows previous: a new base of the same store remembers the base it replaces. Another store
  // starts with no former base, as no working copy of it descends from the other store's base.
  succeeding(previous: WorkingCopyStore | null): WorkingCopyStore {
    if (!previous?.store.equals(this.store)) {
      return new WorkingCopyStore(this.store, this.base, null);
    }

    return new WorkingCopyStore(
      this.store,
      this.base,
      SnapshotName.same(previous.base, this.base)
        ? previous.formerBase
        : previous.base,
    );
  }

  // The store and its base; the former base is history, not part of what was declared.
  equals(other: WorkingCopyStore | null): boolean {
    return (
      other !== null &&
      other.store.equals(this.store) &&
      SnapshotName.same(other.base, this.base)
    );
  }
}

export const sameWorkingCopyStore = (
  one: WorkingCopyStore | null,
  other: WorkingCopyStore | null,
): boolean => (one === null ? other === null : one.equals(other));
