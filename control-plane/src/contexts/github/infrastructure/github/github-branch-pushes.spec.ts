import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import { GitHubBranchPushes } from '@github/infrastructure/github/github-branch-pushes';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:timers/promises', () => ({
  setTimeout: vi.fn(async () => undefined),
}));

const WORKSPACE = WorkspaceId.of('ws_1');

const PULL_REQUEST = PullRequestUrl.of('https://github.com/acme/api/pull/7');

const BRANCH = 'feat/team-filter';

const access = partial<RepositoryAccessPort>({
  credential: vi.fn(async () => ({
    username: 'x-access-token',
    password: 'tok_1',
  })),
});

const mergeability = {
  mergeabilityOf: vi.fn(async () => ({
    state: 'open' as const,
    mergeable: false,
    branch: BRANCH,
    base: 'main',
  })),
};

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers });

let asked: string[] = [];

// The branch took heads h1 then h2; main took m1 before h1 and m2 after it, and h1 still held m1.
const github = () =>
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);

    if (url.includes('/activity?ref=refs%2Fheads%2Ffeat%2Fteam-filter')) {
      return json([
        { id: 40, after: 'h2' },
        { id: 20, after: 'h1' },
      ]);
    }
    if (
      url.includes('/activity?ref=refs%2Fheads%2Fmain') &&
      !url.includes('page=2')
    ) {
      return json(
        [
          { id: 50, after: 'm3' },
          { id: 30, after: 'm2' },
        ],
        {
          link: '<https://api.github.com/repos/acme/api/activity?ref=refs%2Fheads%2Fmain&per_page=100&page=2>; rel="next"',
        },
      );
    }
    if (url.includes('/activity?ref=refs%2Fheads%2Fmain')) {
      return json([
        { id: 10, after: 'm1' },
        { id: 5, after: '0000000000000000000000000000000000000000' },
      ]);
    }
    if (url.includes('/compare/m1...h1')) {
      return json({ status: 'ahead' });
    }
    if (url.includes('/compare/m2...h2')) {
      return json({ status: 'diverged' });
    }
    return new Response('{}', { status: 404 });
  });

beforeEach(() => {
  asked = [];
  github();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GitHubBranchPushes', () => {
  it('reads by the order GitHub took the pushes whether each head held its base, and whether the base moved before the next push', async () => {
    const pushes = new GitHubBranchPushes(access, mergeability);

    expect(
      await pushes.onBase(WORKSPACE, PULL_REQUEST, ['h1', 'h2', 'gone']),
    ).toEqual([
      { head: 'h1', heldBase: true, baseMovedSince: true },
      { head: 'h2', heldBase: false, baseMovedSince: true },
    ]);
    expect(asked.filter((each) => each.includes('main'))).toHaveLength(2);
  });

  it('asks GitHub nothing for no heads', async () => {
    const pushes = new GitHubBranchPushes(access, mergeability);

    expect(await pushes.onBase(WORKSPACE, PULL_REQUEST, [])).toEqual([]);
    expect(asked).toEqual([]);
  });
});
