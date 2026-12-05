import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const WORKING_COPY_STORE_SOURCES = Symbol('WORKING_COPY_STORE_SOURCES');

export interface WorkingCopyStoreSourcesPort {
  ofLine(lineId: LineId): Promise<WorkingCopyRequirement | null>;

  ofWorkspace(workspaceId: WorkspaceId): Promise<WorkingCopyRequirement>;
}
