import type {
  RepositoryStarsPort,
  StarRead,
} from '@github/application/ports/repository-stars.port';
import { callRetrying } from '@github/infrastructure/github/github.rest';
import type { LinkedAccountsPort } from '@identity/application/ports/linked-accounts.port';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const STARRED = 204;

const NOT_STARRED = 404;

const starredPath = (repository: string): string =>
  `/user/starred/${repository.split('/').map(encodeURIComponent).join('/')}`;

export class GitHubRepositoryStars implements RepositoryStarsPort {
  constructor(private readonly accounts: LinkedAccountsPort) {}

  async readOf(userId: UserId, repository: string): Promise<StarRead> {
    const status = await this.send(userId, repository, 'GET');

    if (status === STARRED) {
      return 'starred';
    }

    return status === NOT_STARRED ? 'not-starred' : 'unknown';
  }

  async star(userId: UserId, repository: string): Promise<StarRead> {
    return (await this.send(userId, repository, 'PUT')) === STARRED
      ? 'starred'
      : 'unknown';
  }

  private async send(
    userId: UserId,
    repository: string,
    method: 'GET' | 'PUT',
  ): Promise<number | null> {
    const token = await this.accounts.tokenFor(userId, 'github');

    if (token === null) {
      return null;
    }

    try {
      const response = await callRetrying(starredPath(repository), token, {
        method,
      });
      await response.body?.cancel();

      return response.status;
    } catch {
      return null;
    }
  }
}
