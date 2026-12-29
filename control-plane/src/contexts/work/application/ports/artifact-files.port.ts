import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { AttachmentId } from '@work/domain/value-objects/attachment-id.vo';

export const ARTIFACT_FILES = Symbol('ARTIFACT_FILES');

export interface ArtifactFilesPort {
  // Safe to repeat: a file that is gone already is fine.
  discard(
    workspaceId: WorkspaceId,
    ids: readonly AttachmentId[],
  ): Promise<void>;
}
