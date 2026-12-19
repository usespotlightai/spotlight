import type { KeptWorkingCopyStoreContract } from '@runners/application/contracts/working-copy-store.contract';
import type { KeptStore } from '@runs/domain/value-objects/archive-location.vo';
import {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';

const snapshotOf = (name: string | null): SnapshotName | null =>
  name === null ? null : SnapshotName.of(name);

export const keptStoreOf = (
  store: KeptWorkingCopyStoreContract | null,
): KeptStore | null =>
  store
    ? {
        store: WorkingCopyStoreName.of(store.store),
        base: snapshotOf(store.base),
        formerBase: snapshotOf(store.formerBase),
      }
    : null;
