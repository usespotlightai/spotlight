import { CollaboratorRoleUnreadableError } from '@github/application/errors/collaborator-role-unreadable.error';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import {
  GitHubRepositoryCollaborators,
  ROLE_REMEMBERED_MS,
} from '@github/infrastructure/github/github-repository-collaborators';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterEach, describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const REPOSITORY = Repository.of('acme/api');

const access = partial<RepositoryAccessPort>({
  credential: async () => ({ username: 'x-access-token', password: 'tok_1' }),
});

const answering = (status: number, body: unknown = {}) => {
  const fetched = vi.fn(async (_url: string) => ({
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers(),
    json: async () => body,
  }));
  vi.stubGlobal('fetch', fetched);
  return fetched;
};

const collaborators = (now = { at: 0 }) => ({
  now,
  service: new GitHubRepositoryCollaborators(access, {
    now: () => new Date(now.at),
    sleep: async () => {},
  }),
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GitHubRepositoryCollaborators', () => {
  it('asks GitHub for the role of a login on the repository', async () => {
    const fetched = answering(200, {
      permission: 'write',
      role_name: 'maintain',
    });
    const { service } = collaborators();

    expect(await service.roleOf(WORKSPACE, REPOSITORY, 'grace')).toBe(
      'maintain',
    );
    expect(fetched.mock.calls[0]?.[0]).toBe(
      'https://api.github.com/repos/acme/api/collaborators/grace/permission',
    );
  });

  it('gives no role to a login GitHub does not know on the repository', async () => {
    answering(404);
    const { service } = collaborators();

    expect(await service.roleOf(WORKSPACE, REPOSITORY, 'stranger')).toBeNull();
  });

  it('says plainly when the installation may not read roles', async () => {
    answering(403, { message: 'Resource not accessible by integration' });
    const { service } = collaborators();

    await expect(
      service.roleOf(WORKSPACE, REPOSITORY, 'grace'),
    ).rejects.toBeInstanceOf(CollaboratorRoleUnreadableError);
  });

  it('keeps a rate limit a retryable failure, not a missing permission', async () => {
    answering(403, { message: 'API rate limit exceeded' });
    const { service } = collaborators();

    const failure = await service
      .roleOf(WORKSPACE, REPOSITORY, 'grace')
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(UpstreamError);
    expect(failure).not.toBeInstanceOf(CollaboratorRoleUnreadableError);
  });

  it('remembers an answer for a while, then asks again', async () => {
    const fetched = answering(200, { permission: 'read', role_name: 'read' });
    const { service, now } = collaborators();

    await service.roleOf(WORKSPACE, REPOSITORY, 'grace');
    await service.roleOf(WORKSPACE, REPOSITORY, 'Grace');
    expect(fetched).toHaveBeenCalledTimes(1);

    now.at = ROLE_REMEMBERED_MS + 1;
    await service.roleOf(WORKSPACE, REPOSITORY, 'grace');
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it('does not remember a failure', async () => {
    answering(500);
    const { service } = collaborators();

    await expect(
      service.roleOf(WORKSPACE, REPOSITORY, 'grace'),
    ).rejects.toBeInstanceOf(UpstreamError);

    const fetched = answering(200, { permission: 'write', role_name: 'write' });
    expect(await service.roleOf(WORKSPACE, REPOSITORY, 'grace')).toBe('write');
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
