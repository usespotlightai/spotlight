import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const REPOSITORY_COLLABORATORS = Symbol('REPOSITORY_COLLABORATORS');

export type CollaboratorRole =
  | 'admin'
  | 'maintain'
  | 'write'
  | 'triage'
  | 'read';

export interface RepositoryCollaboratorsPort {
  // The login's own role on the repository, asked of GitHub. A webhook's
  // author_association is told from the App's point of view and calls an org
  // member whose membership is private an outsider; this does not.
  roleOf(
    workspaceId: WorkspaceId,
    repository: Repository,
    login: string,
  ): Promise<CollaboratorRole | null>;
}
