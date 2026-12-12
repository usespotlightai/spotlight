import { NoGitHubInstallationError } from '@github/application/errors/no-github-installation.error';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import { GitHubBranchActivity } from '@github/infrastructure/github/github-branch-activity';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:timers/promises', () => ({
  setTimeout: vi.fn(async () => undefined),
}));

const WORKSPACE = WorkspaceId.of('ws_1');

const REPOSITORY = Repository.of('acme/api');

const access = partial<RepositoryAccessPort>({
  credential: vi.fn(async () => ({
    username: 'x-access-token',
    password: 'tok_1',
  })),
});

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers });

const NEXT =
  '<https://api.github.com/repos/acme/api/activity?ref=refs%2Fheads%2Fmain&per_page=100&page=2>; rel="next"';

let asked: string[] = [];

beforeEach(() => {
  asked = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);

    if (url.includes('refs%2Fheads%2Fbusy')) {
      return json(
        [
          {
            id: 900 - asked.length,
            after: 'b1',
            timestamp: '2026-12-10T10:06:00Z',
          },
        ],
        {
          link: '<https://api.github.com/repos/acme/api/activity?ref=refs%2Fheads%2Fbusy&page=next>; rel="next"',
        },
      );
    }
    if (url.includes('refs%2Fheads%2Felsewhere')) {
      return json(
        [{ id: 60, after: 'e1', timestamp: '2026-12-10T10:06:00Z' }],
        {
          link: '<https://api.github.com.example.net/repos/acme/api/activity?page=2>; rel="next"',
        },
      );
    }
    if (url.includes('/activity') && url.includes('page=2')) {
      return json([
        { id: 10, after: 'm1', timestamp: '2026-12-10T10:01:00Z' },
        {
          id: 5,
          after: '0000000000000000000000000000000000000000',
          timestamp: '2026-12-10T10:00:00Z',
        },
      ]);
    }
    if (url.includes('/activity')) {
      return json(
        [
          { id: 50, after: 'm3', timestamp: '2026-12-10T10:05:00Z' },
          { id: 30, after: 'm2', timestamp: '2026-12-10T10:03:00Z' },
        ],
        { link: NEXT },
      );
    }
    if (url.includes('/compare/m1...renamed')) {
      return json({
        status: 'ahead',
        files: [
          { filename: 'api/src/b.ts', previous_filename: 'api/src/a.ts' },
        ],
      });
    }
    if (url.includes('/compare/m1...huge')) {
      return json({
        status: 'ahead',
        files: Array.from({ length: 300 }, (_, at) => ({ filename: `f${at}` })),
      });
    }
    if (url.includes('/compare/m1...h1')) {
      return json({
        status: 'ahead',
        merge_base_commit: { sha: 'm1' },
        files: [{ filename: 'CHANGELOG.md' }, { filename: 'api/src/a.ts' }],
      });
    }
    if (url.includes('/compare/m2...h2')) {
      return json({
        status: 'diverged',
        merge_base_commit: { sha: 'm1' },
        files: [],
      });
    }
    return json({ status: 'diverged', files: [] });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GitHubBranchActivity', () => {
  const activity = new GitHubBranchActivity(access);

  it('lists a branch’s pushes page by page, without deletions, back to the first one before the given push', async () => {
    expect(await activity.pushesTo(WORKSPACE, REPOSITORY, 'main', 20)).toEqual([
      { id: 50, after: 'm3', at: new Date('2026-12-10T10:05:00Z') },
      { id: 30, after: 'm2', at: new Date('2026-12-10T10:03:00Z') },
      { id: 10, after: 'm1', at: new Date('2026-12-10T10:01:00Z') },
    ]);
    expect(asked[0]).toContain(
      '/repos/acme/api/activity?ref=refs%2Fheads%2Fmain',
    );
  });

  it('says it does not know when GitHub’s activity does not reach back to the push asked about', async () => {
    expect(
      await activity.pushesTo(WORKSPACE, REPOSITORY, 'main', 1),
    ).toBeNull();
  });

  it('says it does not know, rather than return part of the pushes, once it stops paging (R11-P3-13)', async () => {
    expect(
      await activity.pushesTo(WORKSPACE, REPOSITORY, 'busy', 1),
    ).toBeNull();
    expect(
      await activity.pushesTo(WORKSPACE, REPOSITORY, 'busy', null),
    ).toBeNull();
    expect(asked).toHaveLength(60);
  });

  it('stops asking when GitHub will not give the workspace a token, and says so as no failure to retry (R11-P3-13)', async () => {
    const refused = new GitHubBranchActivity(
      partial<RepositoryAccessPort>({
        credential: async () => {
          throw new UpstreamError(
            'GitHub would not mint an installation token',
            '403',
            403,
          );
        },
      }),
    );
    const unconnected = new GitHubBranchActivity(
      partial<RepositoryAccessPort>({
        credential: async () => {
          throw new NoGitHubInstallationError();
        },
      }),
    );

    await expect(
      refused.pushesTo(WORKSPACE, REPOSITORY, 'main', null),
    ).rejects.toMatchObject({ status: 401, retryable: false });
    await expect(
      unconnected.compared(WORKSPACE, REPOSITORY, 'm1', 'h1'),
    ).rejects.toMatchObject({ status: 401, retryable: false });
    expect(asked).toEqual([]);
  });

  it('follows no next page on another host', async () => {
    await activity.pushesTo(WORKSPACE, REPOSITORY, 'elsewhere', null);

    expect(asked).toHaveLength(1);
  });

  it('stops at the first page that reaches before the given push', async () => {
    await activity.pushesTo(WORKSPACE, REPOSITORY, 'main', 40);

    expect(asked).toHaveLength(1);
  });

  it('says which base commit a head was built on, and the files it changed from it (R11-P3-18)', async () => {
    expect(await activity.compared(WORKSPACE, REPOSITORY, 'm1', 'h1')).toEqual({
      mergeBase: 'm1',
      changed: ['CHANGELOG.md', 'api/src/a.ts'],
    });
    expect(await activity.compared(WORKSPACE, REPOSITORY, 'm2', 'h2')).toEqual({
      mergeBase: 'm1',
      changed: [],
    });
    expect(
      (await activity.compared(WORKSPACE, REPOSITORY, 'm3', 'h3')).mergeBase,
    ).toBeNull();
  });

  it('asks GitHub once for two commits named by their full ids, per workspace (R11-P3-44)', async () => {
    const fresh = new GitHubBranchActivity(access);
    const base = 'a'.repeat(40);
    const head = 'b'.repeat(40);

    await fresh.compared(WORKSPACE, REPOSITORY, base, head);
    await fresh.compared(WORKSPACE, REPOSITORY, base, head);
    await fresh.compared(WorkspaceId.of('ws_other'), REPOSITORY, base, head);
    await fresh.compared(WORKSPACE, REPOSITORY, 'm1', 'h1');
    await fresh.compared(WORKSPACE, REPOSITORY, 'm1', 'h1');

    expect(asked.filter((each) => each.includes('/compare/'))).toHaveLength(4);
  });

  it('reads a renamed file under both its paths, and no files from a list GitHub cut short', async () => {
    expect(
      (await activity.compared(WORKSPACE, REPOSITORY, 'm1', 'renamed')).changed,
    ).toEqual(['api/src/b.ts', 'api/src/a.ts']);
    expect(
      (await activity.compared(WORKSPACE, REPOSITORY, 'm1', 'huge')).changed,
    ).toEqual([]);
  });
});
