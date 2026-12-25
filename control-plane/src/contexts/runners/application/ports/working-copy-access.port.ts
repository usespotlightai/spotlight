import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const WORKING_COPY_ACCESS = Symbol('WORKING_COPY_ACCESS');

// Answered by the context that has the working copy: whether a person may open it now.
export interface WorkingCopyAccessPort {
  mayOpen(
    person: UserId,
    workspaceId: WorkspaceId,
    key: string,
  ): Promise<boolean>;
}
