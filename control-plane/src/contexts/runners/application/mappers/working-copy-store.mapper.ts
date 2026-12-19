import type {
  KeptWorkingCopyStoreContract,
  WorkingCopyStoreContract,
} from '@runners/application/contracts/working-copy-store.contract';
import type { WorkingCopyStore } from '@runners/domain/value-objects/working-copy-store.vo';

export const workingCopyStoreContract = (
  store: WorkingCopyStore | null,
): WorkingCopyStoreContract | null =>
  store ? { store: store.store.value, base: store.base?.value ?? null } : null;

export const keptWorkingCopyStoreContract = (
  store: WorkingCopyStore | null,
): KeptWorkingCopyStoreContract | null =>
  store
    ? {
        store: store.store.value,
        base: store.base?.value ?? null,
        formerBase: store.formerBase?.value ?? null,
      }
    : null;
