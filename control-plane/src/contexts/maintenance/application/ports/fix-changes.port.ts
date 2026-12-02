import type { ChangedFile } from '@maintenance/domain/value-objects/config-source';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const FIX_CHANGES = Symbol('MAINTENANCE_FIX_CHANGES');

/** The files that the merged pull request of a maintenance fix changed. */
export interface FixChangesPort {
  changedIn(
    workspaceId: WorkspaceId,
    pullRequest: string,
  ): Promise<readonly ChangedFile[]>;
}
