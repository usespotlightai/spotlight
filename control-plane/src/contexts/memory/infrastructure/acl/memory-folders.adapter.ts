import { NoGitHubInstallationError } from '@github/application/errors/no-github-installation.error';
import { RepositoryUnreachableError } from '@github/application/errors/repository-unreachable.error';
import type { RepositoryContentsPort } from '@github/application/ports/repository-contents.port';
import type { MemoryFoldersPort } from '@memory/application/ports/memory-folders.port';
import type { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class MemoryFolders implements MemoryFoldersPort {
  constructor(private readonly contents: RepositoryContentsPort) {}

  async filesIn(
    workspaceId: WorkspaceId,
    source: MemorySetSource,
  ): Promise<ReadonlyMap<string, string | null> | null> {
    try {
      const head = await this.contents.headOf(workspaceId, source.repository);
      const files = await this.contents.filesIn(
        workspaceId,
        source.repository,
        source.path,
        head.commit,
      );

      return new Map(files.map((each) => [each.name, each.content]));
    } catch (error) {
      if (
        error instanceof RepositoryUnreachableError ||
        error instanceof NoGitHubInstallationError
      ) {
        return null;
      }
      throw error;
    }
  }
}
