import { GitHubRepositoryStars } from '@github/infrastructure/github/github-repository-stars';
import { firstOf } from '@shared-kernel/domain/item-at';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { afterEach, describe, expect, it, vi } from 'vitest';

const LEON = UserId.of('user_leon');

const github = (status: number) => {
  const fetching = vi.fn(async (_url: string, _init?: RequestInit) => ({
    status,
    body: null,
  }));
  vi.stubGlobal('fetch', fetching);

  return fetching;
};

const stars = (token: string | null = 'ghu_live') =>
  new GitHubRepositoryStars({ tokenFor: vi.fn(async () => token) });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GitHubRepositoryStars', () => {
  it('reads a star with the person’s own GitHub token', async () => {
    const fetching = github(204);

    await expect(
      stars().readOf(LEON, 'usespotlightai/spotlight'),
    ).resolves.toBe('starred');
    const [url, init] = firstOf(fetching.mock.calls) ?? [];
    expect(url).toBe(
      'https://api.github.com/user/starred/usespotlightai/spotlight',
    );
    expect(init?.method).toBe('GET');
    expect(new Headers(init?.headers).get('authorization')).toBe(
      'Bearer ghu_live',
    );
  });

  it('reads no star where GitHub finds none', async () => {
    github(404);

    await expect(
      stars().readOf(LEON, 'usespotlightai/spotlight'),
    ).resolves.toBe('not-starred');
  });

  it('cannot say where the token has no permission to read stars', async () => {
    github(403);

    await expect(
      stars().readOf(LEON, 'usespotlightai/spotlight'),
    ).resolves.toBe('unknown');
  });

  it('asks GitHub nothing where the person has no linked GitHub account', async () => {
    const fetching = github(204);

    await expect(
      stars(null).readOf(LEON, 'usespotlightai/spotlight'),
    ).resolves.toBe('unknown');
    await expect(
      stars(null).star(LEON, 'usespotlightai/spotlight'),
    ).resolves.toBe('unknown');
    expect(fetching).not.toHaveBeenCalled();
  });

  it('stars the repository', async () => {
    const fetching = github(204);

    await expect(stars().star(LEON, 'usespotlightai/spotlight')).resolves.toBe(
      'starred',
    );
    expect(firstOf(fetching.mock.calls)?.[1]?.method).toBe('PUT');
  });

  it('cannot say where GitHub refuses the star', async () => {
    github(403);

    await expect(stars().star(LEON, 'usespotlightai/spotlight')).resolves.toBe(
      'unknown',
    );
  });

  it('cannot say where GitHub does not answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );

    await expect(
      stars().readOf(LEON, 'usespotlightai/spotlight'),
    ).resolves.toBe('unknown');
  });
});
