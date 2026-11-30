import { CollaboratorRoleUnreadableError } from '@github/application/errors/collaborator-role-unreadable.error';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import type {
  CollaboratorRole,
  RepositoryCollaboratorsPort,
} from '@github/application/ports/repository-collaborators.port';
import { answered, call } from '@github/infrastructure/github/github.rest';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const NOT_FOUND = 404;

const FORBIDDEN = 403;

// A role changes rarely, while one outside contributor can send many
// deliveries in a row; remember an answer for a while.
export const ROLE_REMEMBERED_MS = 10 * 60 * 1000;

const REMEMBERED_AT_MOST = 2_000;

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

interface Remembered {
  readonly role: CollaboratorRole | null;
  readonly until: number;
}

const roleIn = (answer: PermissionAnswer): CollaboratorRole | null =>
  ROLES.find((each) => each === answer.role_name) ??
  ROLES.find((each) => each === answer.permission) ??
  null;

export class GitHubRepositoryCollaborators implements RepositoryCollaboratorsPort {
  private readonly remembered = new Map<string, Remembered>();

  constructor(
    private readonly access: RepositoryAccessPort,
    private readonly clock: ClockPort,
  ) {}

  async roleOf(
    workspaceId: WorkspaceId,
    repository: Repository,
    login: string,
  ): Promise<CollaboratorRole | null> {
    const key = `${workspaceId.value}|${repository.value}|${login.toLowerCase()}`;
    const now = this.clock.now().getTime();
    const known = this.remembered.get(key);

    if (known && known.until > now) {
      return known.role;
    }

    const role = await this.asked(workspaceId, repository, login);

    this.remembered.delete(key);
    this.remembered.set(key, { role, until: now + ROLE_REMEMBERED_MS });

    if (this.remembered.size > REMEMBERED_AT_MOST) {
      const oldest = this.remembered.keys().next();

      if (!oldest.done) {
        this.remembered.delete(oldest.value);
      }
    }

    return role;
  }

  private async asked(
    workspaceId: WorkspaceId,
    repository: Repository,
    login: string,
  ): Promise<CollaboratorRole | null> {
    const operation = `GitHub would not return the role of ${login} on ${repository.value}`;
    const { password } = await this.access.credential(workspaceId);
    const response = await call(
      `/repos/${repository.owner}/${repository.name}/collaborators/${encodeURIComponent(login)}/permission`,
      password,
    );

    if (response.status === NOT_FOUND) {
      return null;
    }

    try {
      return roleIn(await answered<PermissionAnswer>(response, operation));
    } catch (error) {
      if (
        error instanceof UpstreamError &&
        error.status === FORBIDDEN &&
        !error.retryable
      ) {
        throw new CollaboratorRoleUnreadableError(operation, error.message);
      }
      throw error;
    }
  }
}
