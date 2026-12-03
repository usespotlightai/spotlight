import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import { GitHubCheckRuns } from '@github/infrastructure/github/github-check-runs';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { InvalidPullRequestError } from '@shared-kernel/domain/exceptions/invalid-pull-request.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterEach, describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const PULL_REQUEST = PullRequestUrl.of('https://github.com/acme/api/pull/7');

const checks = new GitHubCheckRuns(
  partial<RepositoryAccessPort>({
    credential: vi.fn(async () => ({
      username: 'x-access-token',
      password: 'tok_1',
    })),
  }),
);

const answering = (status: number, body: unknown) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: new Headers(),
  json: async () => body,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('check runs that Spotlight posts on GitHub', () => {
  it('posts a completed check run on the head, with its verdict', async () => {
    const fetched = vi.fn(async (_url: string, _init: RequestInit) =>
      answering(201, { id: 1 }),
    );
    vi.stubGlobal('fetch', fetched);

    await checks.publish(WORKSPACE, PULL_REQUEST, {
      name: 'Spotlight: fix removes the cause',
      head: 'abc1234',
      conclusion: 'failure',
      title: 'No History check ran on this commit',
      summary: 'Nothing shows that this fix removes the pattern’s cause.',
    });

    const [url, init] = fetched.mock.calls[0] ?? ['', {}];
    expect(url).toBe('https://api.github.com/repos/acme/api/check-runs');
    expect(init.method).toBe('POST');
    expect(
      JSON.parse(typeof init.body === 'string' ? init.body : ''),
    ).toMatchObject({
      name: 'Spotlight: fix removes the cause',
      head_sha: 'abc1234',
      status: 'completed',
      conclusion: 'failure',
      output: { title: 'No History check ran on this commit' },
    });
    expect(
      JSON.parse(typeof init.body === 'string' ? init.body : ''),
    ).not.toHaveProperty('completed_at');
  });

  it('says so when the App may not write checks', async () => {
    vi.stubGlobal('fetch', async () =>
      answering(403, { message: 'Resource not accessible by integration' }),
    );

    await expect(
      checks.publish(WORKSPACE, PULL_REQUEST, {
        name: 'Spotlight: fix removes the cause',
        head: 'abc1234',
        conclusion: 'success',
        title: 'Caught',
        summary: 'Caught.',
      }),
    ).rejects.toBeInstanceOf(UpstreamError);
  });

  it('refuses a pull request that is not on GitHub', async () => {
    await expect(
      checks.publish(
        WORKSPACE,
        PullRequestUrl.of('https://gitlab.com/acme/api/-/merge_requests/7'),
        {
          name: 'Spotlight: fix removes the cause',
          head: 'abc1234',
          conclusion: 'success',
          title: 'Caught',
          summary: 'Caught.',
        },
      ),
    ).rejects.toBeInstanceOf(InvalidPullRequestError);
  });
});
