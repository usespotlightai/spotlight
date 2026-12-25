import { InstallationRefusedError } from '@github/application/errors/installation-refused.error';
import { NoGitHubInstallationError } from '@github/application/errors/no-github-installation.error';
import type { BranchPushesPort } from '@github/application/ports/branch-pushes.port';
import { NoRepositoryAccessError } from '@maintenance/application/errors/no-repository-access.error';
import { PushesOnBase } from '@maintenance/infrastructure/acl/pushes-on-base.adapter';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const MOVED = [{ head: 'abc1234', baseMoved: true }];

const reading = (onBase: BranchPushesPort['onBase']) =>
  new PushesOnBase(partial<BranchPushesPort>({ onBase }));

const failing =
  (status: number, retryable = false) =>
  async () => {
    throw new UpstreamError('GitHub', 'failed', status, retryable);
  };

const of = (port: PushesOnBase, repositories: readonly string[]) =>
  port.of(
    WORKSPACE,
    repositories.map((each) => `https://github.com/${each}/pull/7`),
    ['abc1234'],
    { afterRunStartMs: null },
  );

describe('reading the pushes of a task in each repository', () => {
  it('says what GitHub answered for each, whichever refuses', async () => {
    const port = reading(async (_workspace, pullRequest) =>
      pullRequest.repository?.value === 'acme/api' ? MOVED : failing(403)(),
    );

    expect(await of(port, ['acme/api', 'acme/docs'])).toEqual([
      { kind: 'read', repository: Repository.of('acme/api'), pushes: MOVED },
      { kind: 'refused', repository: Repository.of('acme/docs') },
    ]);
  });

  it.each([
    [401, 'refused'],
    [403, 'refused'],
    [404, 'gone'],
  ])('takes a %d as %s', async (status, kind) => {
    expect(await of(reading(failing(status)), ['acme/api'])).toEqual([
      { kind, repository: Repository.of('acme/api') },
    ]);
  });

  it('does not know when GitHub’s activity does not reach the pushes', async () => {
    expect(
      await of(
        reading(async () => null),
        ['acme/api'],
      ),
    ).toEqual([{ kind: 'unknown', repository: Repository.of('acme/api') }]);
  });

  it.each([
    ['is not connected', new NoGitHubInstallationError()],
    ['has the app suspended', new InstallationRefusedError(403)],
  ])('says so of a workspace that %s', async (_name, error) => {
    await expect(
      of(
        reading(async () => {
          throw error;
        }),
        ['acme/api'],
      ),
    ).rejects.toBeInstanceOf(NoRepositoryAccessError);
  });

  it('throws a failure GitHub may recover from, to be read again', async () => {
    await expect(of(reading(failing(502, true)), ['acme/api'])).rejects.toThrow(
      UpstreamError,
    );
  });
});
