import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import { GitHubRepositorySettings } from '@github/infrastructure/github/github-repository-settings';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const access = partial<RepositoryAccessPort>({
  credential: vi.fn(async () => ({
    username: 'x-access-token',
    password: 'tok_1',
  })),
});

const workspaceId = WorkspaceId.of('ws_1');

const repository = Repository.of('acme/config');

interface Answer {
  readonly status: number;
  readonly body?: unknown;
}

let sent: { readonly url: string }[] = [];

const answering = ({ status, body = {} }: Answer) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
});

const routing = (route: () => Answer) =>
  vi.stubGlobal('fetch', async (url: string) => {
    sent.push({ url });

    return answering(route());
  });

describe('GitHubRepositorySettings', () => {
  beforeEach(() => {
    sent = [];
    vi.clearAllMocks();
  });

  afterEach(() => vi.unstubAllGlobals());

  describe('reading the default branch', () => {
    it('reads only the name of the default branch, in one call', async () => {
      routing(() => ({ status: 200, body: { default_branch: 'trunk' } }));

      await expect(
        new GitHubRepositorySettings(access).defaultBranchNameOf(
          workspaceId,
          repository,
        ),
      ).resolves.toBe('trunk');
      expect(sent.map((each) => each.url)).toEqual([
        expect.stringMatching(/\/repos\/acme\/config$/),
      ]);
    });

    it('carries GitHub’s error when the read fails', async () => {
      routing(() => ({ status: 404, body: { message: 'Not Found' } }));

      await expect(
        new GitHubRepositorySettings(access).defaultBranchNameOf(
          workspaceId,
          repository,
        ),
      ).rejects.toThrow(
        'GitHub would not return the default branch of acme/config: Not Found',
      );
    });
  });

  describe('reading the visibility', () => {
    const visibility = () =>
      new GitHubRepositorySettings(access).visibilityOf(
        workspaceId,
        repository,
      );

    it('reads a public repository', async () => {
      routing(() => ({ status: 200, body: { private: false } }));

      expect(await visibility()).toBe('public');
      expect(sent[0]?.url).toContain('/repos/acme/config');
    });

    it('reads a private repository', async () => {
      routing(() => ({ status: 200, body: { private: true } }));

      expect(await visibility()).toBe('private');
    });

    it('treats an answer without the private flag as private', async () => {
      routing(() => ({ status: 200, body: {} }));

      expect(await visibility()).toBe('private');
    });

    it('fails when GitHub does not answer', async () => {
      routing(() => ({ status: 404, body: { message: 'Not Found' } }));

      await expect(visibility()).rejects.toThrow(/visibility of acme\/config/);
    });
  });
});
