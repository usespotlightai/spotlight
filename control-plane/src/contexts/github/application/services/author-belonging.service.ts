import { CollaboratorRoleUnreadableError } from '@github/application/errors/collaborator-role-unreadable.error';
import type {
  CollaboratorRole,
  RepositoryCollaboratorsPort,
} from '@github/application/ports/repository-collaborators.port';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// Roles that let a person change what a pull request does. A public
// repository gives every GitHub user 'read', so read alone is not belonging.
const BELONGING_ROLES: ReadonlySet<CollaboratorRole> = new Set([
  'admin',
  'maintain',
  'write',
  'triage',
]);

const repositoryOf = (pullRequest: string | null): Repository | null => {
  try {
    return nonEmpty(pullRequest)
      ? PullRequestUrl.of(pullRequest).repository
      : null;
  } catch {
    return null;
  }
};

export interface Authored {
  readonly pullRequest: string | null;
  readonly login: string | null;
  readonly byBot: boolean;
  readonly outside: boolean;
}

export class AuthorBelonging {
  constructor(
    private readonly collaborators: RepositoryCollaboratorsPort,
    private readonly logger: LoggerPort,
  ) {}

  // Whether the author is outside the repository. GitHub's
  // author_association is told from the App's point of view, which cannot see
  // a private org membership, so an outside answer is checked with GitHub.
  async outside(
    workspaceId: WorkspaceId,
    authored: Authored,
    whenGitHubFails: 'outside' | 'retry' = 'outside',
  ): Promise<boolean> {
    if (!authored.outside || authored.byBot || !nonEmpty(authored.login)) {
      return authored.outside;
    }

    const repository = repositoryOf(authored.pullRequest);

    if (!repository) {
      return true;
    }

    try {
      const role = await this.collaborators.roleOf(
        workspaceId,
        repository,
        authored.login,
      );

      return role === null || !BELONGING_ROLES.has(role);
    } catch (error) {
      if (
        whenGitHubFails === 'retry' &&
        error instanceof UpstreamError &&
        error.retryable
      ) {
        throw error;
      }

      const fields = {
        repository: repository.value,
        login: authored.login,
        reason: error instanceof Error ? error.message : String(error),
      };

      if (error instanceof CollaboratorRoleUnreadableError) {
        this.logger.error(
          { ...fields, cause: 'not-permitted' },
          'GitHub would not let Spotlight read who belongs to the repository, so authors the webhook calls outside stay outside',
        );
      } else {
        this.logger.warn(
          fields,
          'Could not ask GitHub whether an author belongs to the repository',
        );
      }

      return true;
    }
  }
}
