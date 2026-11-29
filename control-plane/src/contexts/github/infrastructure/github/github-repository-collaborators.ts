import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import type {
  CollaboratorRole,
  RepositoryCollaboratorsPort,
} from '@github/application/ports/repository-collaborators.port';
import { answered, call } from '@github/infrastructure/github/github.rest';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const NOT_FOUND = 404;

const ROLES: readonly CollaboratorRole[] = [
  'admin',
  'maintain',
  'write',
  'triage',
  'read',
];

interface PermissionAnswer {
  readonly permission?: string;
  readonly role_name?: string;
}

const roleIn = (answer: PermissionAnswer): CollaboratorRole | null =>
  ROLES.find((each) => each === answer.role_name) ??
  ROLES.find((each) => each === answer.permission) ??
  null;

export class GitHubRepositoryCollaborators implements RepositoryCollaboratorsPort {
  constructor(private readonly access: RepositoryAccessPort) {}

  async roleOf(
    workspaceId: WorkspaceId,
    repository: Repository,
    login: string,
  ): Promise<CollaboratorRole | null> {
    const { password } = await this.access.credential(workspaceId);
    const response = await call(
      `/repos/${repository.owner}/${repository.name}/collaborators/${encodeURIComponent(login)}/permission`,
      password,
    );

    if (response.status === NOT_FOUND) {
      return null;
    }

    return roleIn(
      await answered<PermissionAnswer>(
        response,
        `GitHub would not return the role of ${login} on ${repository.value}`,
      ),
    );
  }
}
