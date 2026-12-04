import type { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const KEPT_WORKING_COPY_STORES = Symbol('KEPT_WORKING_COPY_STORES');

export interface KeptWorkingCopyStoresPort {
  keptIn(workspaceId: WorkspaceId): Promise<readonly WorkingCopyStoreName[]>;
}
