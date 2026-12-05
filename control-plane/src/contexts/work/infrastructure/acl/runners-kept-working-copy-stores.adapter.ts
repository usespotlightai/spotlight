import type { KeptWorkingCopyStoresPort } from '@lines/application/ports/kept-working-copy-stores.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import type { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class RunnersKeptWorkingCopyStores implements KeptWorkingCopyStoresPort {
  constructor(private readonly stores: WorkingCopyStoresPort) {}

  keptIn(workspaceId: WorkspaceId): Promise<readonly WorkingCopyStoreName[]> {
    return this.stores.keptIn(workspaceId);
  }
}
