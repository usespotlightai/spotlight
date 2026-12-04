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
