import type { RepositoryVisibility } from '@github/domain/value-objects/repository-visibility.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const REPOSITORY_SETTINGS = Symbol('REPOSITORY_SETTINGS');

export interface RepositorySettingsPort {
  defaultBranchNameOf(
    workspaceId: WorkspaceId,
    repository: Repository,
  ): Promise<string>;

  visibilityOf(
    workspaceId: WorkspaceId,
    repository: Repository,
  ): Promise<RepositoryVisibility>;
}
