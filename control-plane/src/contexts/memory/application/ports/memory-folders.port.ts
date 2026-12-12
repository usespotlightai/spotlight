import type { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const MEMORY_FOLDERS = Symbol('MEMORY_FOLDERS');

export interface MemoryFoldersPort {
  /**
   * The files right inside the folder at the head of the repository's default branch, by file name with its
   * extension, as in `queues.md`: each one's text, or null when it is not a regular file. Folders inside it are
   * left out. Null when the repository cannot be read.
   */
  filesIn(
    workspaceId: WorkspaceId,
    source: MemorySetSource,
  ): Promise<ReadonlyMap<string, string | null> | null>;
}
