import type { WorkingCopyStore } from '@runners/domain/value-objects/working-copy-store.vo';
import type { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';

interface StoreKeeper {
  readonly isDeleted: boolean;
  readonly keeps: WorkingCopyStoreName | null;
}

export const storesKeptBy = (
  keepers: readonly StoreKeeper[],
): readonly WorkingCopyStoreName[] =>
  keepers.reduce<WorkingCopyStoreName[]>((kept, each) => {
    const store = each.isDeleted ? null : each.keeps;

    return store && !kept.some((other) => other.equals(store))
      ? [...kept, store]
      : kept;
  }, []);

export const isKeptAmong = (
  store: WorkingCopyStoreName,
  kept: readonly WorkingCopyStoreName[],
): boolean => kept.some((each) => each.equals(store));

interface WorkingCopyHolder {
  readonly isDeleted: boolean;
  readonly workingCopies: WorkingCopyStore | null;
}

// The store and base a host's new sandbox opens its working copy with: those of the host's pool, else of its trust.
// A deleted pool or trust keeps none.
export const storeKeptFor = (
  pool: WorkingCopyHolder | null,
  trust: WorkingCopyHolder | null,
): WorkingCopyStore | null => {
  const holder = pool ?? trust;

  return holder && !holder.isDeleted ? holder.workingCopies : null;
};
