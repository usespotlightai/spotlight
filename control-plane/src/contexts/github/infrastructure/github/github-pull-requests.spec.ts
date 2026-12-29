import { setTimeout as sleep } from 'node:timers/promises';

import type { PullRequestOpening } from '@github/application/ports/pull-request.port';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import { GitHubPullRequests } from '@github/infrastructure/github/github-pull-requests';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('node:timers/promises', () => ({
  setTimeout: vi.fn(async () => undefined),
}));

const JSON_OBJECT = z.record(z.string(), z.unknown());

const access = partial<RepositoryAccessPort>({
  credential: vi.fn(async () => ({
    username: 'x-access-token',
    password: 'tok_1',
  })),
});

const opening: PullRequestOpening = {
  workspaceId: WorkspaceId.of('ws_1'),
  repository: Repository.of('acme/api'),
  branch: 'spotlight/task_1',
  base: null,
  title: 'Fix the queue',
  body: 'why',
};

interface Sent {
  readonly url: string;
  readonly method: string;
  readonly body: Record<string, unknown>;
}

let sent: Sent[] = [];

const answering = (status: number, body: unknown) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
});

const repository = (over: { open?: boolean; taken?: boolean } = {}) =>
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    sent.push({
      url,
      method: init.method ?? 'GET',
      body:
        typeof init.body === 'string'
          ? JSON_OBJECT.parse(JSON.parse(init.body))
          : {},
    });

    if (url.endsWith('/repos/acme/api')) {
      return answering(200, { default_branch: 'trunk' });
    }
    if (url.includes('/pulls?state=open')) {
      return answering(
        200,

        over.open
          ? [
              {
                html_url: 'https://github.com/acme/api/pull/3',
                number: 3,
                id: 303,
                base: { repo: { full_name: 'Acme/API' } },
              },
            ]
          : [],
      );
    }
    if (url.endsWith('/pulls/3')) {
      return answering(200, {
        html_url: 'https://github.com/acme/api/pull/3',
        state: 'closed',
        merged: false,
        closed_at: '2026-10-28T09:00:00Z',
      });
    }
    if (url.endsWith('/pulls/5')) {
      return answering(200, {
        id: 505,
        state: 'closed',
        merged: true,
        merged_at: '2026-10-28T10:00:00Z',
        closed_at: '2026-10-28T10:00:00Z',
        merge_commit_sha: 'a'.repeat(40),
      });
    }
    if (url.endsWith('/pulls/6')) {
      return answering(200, {
        state: 'open',
        merged: false,
        head: { sha: 'abc1234' },
      });
    }
    if (url.endsWith('/pulls/9')) {
      return answering(200, {
        state: 'open',
        merged: false,
        head: { ref: 'main', sha: 'd'.repeat(40), repo: { id: 2 } },
        base: { ref: 'main', repo: { id: 1 } },
      });
    }
    if (url.endsWith('/pulls/8')) {
      return answering(200, {
        state: 'open',
        merged: false,
        mergeable: false,
        head: { ref: 'spotlight/task_8', sha: 'c'.repeat(40) },
        base: { ref: 'main' },
      });
    }
    if (url.endsWith('/issues/3/comments')) {
      return answering(201, { id: 1 });
    }
    if (url.endsWith('/pulls') && over.taken) {
      return answering(422, {
        errors: [
          {
            message: 'A pull request already exists for acme:spotlight/task_1.',
          },
        ],
      });
    }
    if (url.endsWith('/pulls')) {
      return answering(201, {
        html_url: 'https://github.com/acme/api/pull/9',
        number: 9,
        id: 909,
        base: { repo: { full_name: 'Acme/API' } },
      });
    }

    return answering(404, { message: `unrouted ${url}` });
  });

const sentTo = (fragment: string) =>
  sent.filter((each) => each.url.includes(fragment));

const lastly = (fragment: string): Sent | undefined => {
  const all = sentTo(fragment);

  return all[all.length - 1];
};

describe('GitHubPullRequests', () => {
  beforeEach(() => {
    sent = [];
    vi.clearAllMocks();
  });

  afterEach(() => vi.unstubAllGlobals());

  describe('opening one for a branch a run pushed', () => {
    it('opens it against the default branch', async () => {
      repository();

      expect(await new GitHubPullRequests(access).open(opening)).toEqual({
        url: 'https://github.com/acme/api/pull/9',
        number: 9,
        id: 909,
        repository: 'Acme/API',
      });

      expect(lastly('/pulls')?.body.base).toBe('trunk');
    });

    it('answers with the one already open when GitHub says the branch has one', async () => {
      repository({ open: true, taken: true });

      expect(await new GitHubPullRequests(access).open(opening)).toEqual({
        url: 'https://github.com/acme/api/pull/3',
        number: 3,
        id: 303,
        repository: 'Acme/API',
      });
    });

    it('carries GitHub’s error where nothing is open for the branch after all', async () => {
      repository({ open: false, taken: true });

      await expect(
        new GitHubPullRequests(access).open(opening),
      ).rejects.toThrow(/already exists/);
    });

    const failingFirst = (times: number, failure: () => unknown) => {
      repository();
      const routed = globalThis.fetch;
      let left = times;

      vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
        if (url.endsWith('/pulls') && left > 0) {
          left -= 1;
          sent.push({ url, method: init.method ?? 'GET', body: {} });

          return failure();
        }

        return routed(url, init);
      });
    };

    it.each([500, 502, 503, 504])(
      'sends it again where GitHub answered %i, after a short wait, and lets go of the failed answer',
      async (status) => {
        vi.mocked(sleep).mockClear();
        const cancel = vi.fn(async () => undefined);
        failingFirst(2, () => ({
          ...answering(status, { message: 'Bad Gateway' }),
          body: { cancel },
        }));

        expect(
          await new GitHubPullRequests(access).open(opening),
        ).toMatchObject({
          url: 'https://github.com/acme/api/pull/9',
        });
        expect(
          sentTo('/pulls').filter((each) => each.method === 'POST'),
        ).toHaveLength(3);
        expect(cancel).toHaveBeenCalledTimes(2);
        expect(vi.mocked(sleep).mock.calls.map(([ms]) => ms)).toEqual([
          250, 1_000,
        ]);
      },
    );

    it('does not send again where GitHub took too long to answer', async () => {
      failingFirst(1, () => {
        throw new DOMException('The operation timed out.', 'TimeoutError');
      });

      await expect(
        new GitHubPullRequests(access).open(opening),
      ).rejects.toThrow(/POST/);
      expect(
        sentTo('/pulls').filter((each) => each.method === 'POST'),
      ).toHaveLength(1);
    });

    it('sends it again where GitHub sent no answer', async () => {
      failingFirst(1, () => {
        throw new TypeError('fetch failed');
      });

      expect(await new GitHubPullRequests(access).open(opening)).toMatchObject({
        url: 'https://github.com/acme/api/pull/9',
      });
    });

    it('stops after a few tries, carrying GitHub’s error', async () => {
      failingFirst(5, () => answering(503, { message: 'Service Unavailable' }));

      await expect(
        new GitHubPullRequests(access).open(opening),
      ).rejects.toMatchObject({ status: 503, retryable: true });
      expect(
        sentTo('/pulls').filter((each) => each.method === 'POST'),
      ).toHaveLength(3);
    });

    it('does not send again what GitHub refused', async () => {
      repository({ open: false, taken: true });

      await expect(
        new GitHubPullRequests(access).open(opening),
      ).rejects.toThrow(/already exists/);
      expect(
        sentTo('/pulls').filter((each) => each.method === 'POST'),
      ).toHaveLength(1);
    });

    it('writes no commit of its own', async () => {
      repository();

      await new GitHubPullRequests(access).open(opening);

      expect(sentTo('/git/')).toHaveLength(0);
    });
  });

  describe('editing one', () => {
    const editing = (
      body: string | null,
      link = 'https://github.com/acme/api/pull/3',
    ) => ({
      workspaceId: WorkspaceId.of('ws_1'),
      pullRequest: PullRequestUrl.of(link),
      title: 'Fix the queue, twice',
      body,
    });

    it('changes its title and body', async () => {
      repository();

      await new GitHubPullRequests(access).edit(editing('what changed'));

      expect(sent).toEqual([
        {
          url: 'https://api.github.com/repos/acme/api/pulls/3',
          method: 'PATCH',
          body: { title: 'Fix the queue, twice', body: 'what changed' },
        },
      ]);
    });

    it('leaves its body where none is handed over', async () => {
      repository();

      await new GitHubPullRequests(access).edit(editing(null));

      expect(lastly('/pulls/3')?.body).toEqual({
        title: 'Fix the queue, twice',
      });
    });

    it('rejects a link that names no pull request', async () => {
      repository();

      await expect(
        new GitHubPullRequests(access).edit(
          editing(null, 'https://github.com/acme/api'),
        ),
      ).rejects.toThrow(/is not a GitHub pull request/);
      expect(sent).toEqual([]);
    });

    it('carries GitHub’s error', async () => {
      repository();

      await expect(
        new GitHubPullRequests(access).edit(
          editing(null, 'https://github.com/acme/api/pull/4'),
        ),
      ).rejects.toThrow(/would not edit/);
    });
  });

  describe('closing one', () => {
    const at = (number = 3) => ({
      workspaceId: WorkspaceId.of('ws_1'),
      repository: Repository.of('acme/api'),
      number,
    });

    it('closes it, and says when GitHub closed it', async () => {
      repository();

      expect(await new GitHubPullRequests(access).close(at())).toEqual(
        new Date('2026-10-28T09:00:00Z'),
      );

      expect(sent).toEqual([
        {
          url: 'https://api.github.com/repos/acme/api/pulls/3',
          method: 'PATCH',
          body: { state: 'closed' },
        },
      ]);
    });

    it('comments on it', async () => {
      repository();

      await new GitHubPullRequests(access).comment(
        at(),
        'Spotlight closed this pull request.',
      );

      expect(sent).toEqual([
        {
          url: 'https://api.github.com/repos/acme/api/issues/3/comments',
          method: 'POST',
          body: { body: 'Spotlight closed this pull request.' },
        },
      ]);
    });

    it('never comments twice where GitHub sent no answer', async () => {
      vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
        sent.push({ url, method: init.method ?? 'GET', body: {} });
        throw new TypeError('fetch failed');
      });

      await expect(
        new GitHubPullRequests(access).comment(at(), 'Closed.'),
      ).rejects.toThrow(/sent no answer/);
      expect(sent).toHaveLength(1);
    });

    it('moves it into another base branch', async () => {
      repository();

      await new GitHubPullRequests(access).retarget(at(), 'release/1.x');

      expect(sent).toEqual([
        {
          url: 'https://api.github.com/repos/acme/api/pulls/3',
          method: 'PATCH',
          body: { base: 'release/1.x' },
        },
      ]);
    });

    it('moves it into the default branch when no base is named', async () => {
      repository();

      await new GitHubPullRequests(access).retarget(at(), null);

      expect(sent[sent.length - 1]).toEqual({
        url: 'https://api.github.com/repos/acme/api/pulls/3',
        method: 'PATCH',
        body: { base: 'trunk' },
      });
    });

    it('carries GitHub’s error when it would not close it', async () => {
      repository();

      await expect(new GitHubPullRequests(access).close(at(4))).rejects.toThrow(
        /would not close acme\/api#4/,
      );
    });
  });

  describe('reading its status', () => {
    const at = (number: number) => ({
      workspaceId: WorkspaceId.of('ws_1'),
      repository: Repository.of('acme/api'),
      number,
    });

    it('says whether it is open, closed or merged, when it ended, how, as its webhook would, and its head', async () => {
      repository();
      const pullRequests = new GitHubPullRequests(access);

      expect(await pullRequests.statusOf(at(6))).toEqual({
        state: 'open',
        closedAt: null,
        gitHubId: null,
        mergeCommit: null,
        head: 'abc1234',
      });
      expect(await pullRequests.statusOf(at(3))).toEqual({
        state: 'closed',
        closedAt: new Date('2026-10-28T09:00:00Z'),
        gitHubId: null,
        mergeCommit: null,
        head: null,
      });
      expect(await pullRequests.statusOf(at(5))).toEqual({
        state: 'merged',
        closedAt: new Date('2026-10-28T10:00:00Z'),
        gitHubId: 505,
        mergeCommit: 'a'.repeat(40),
        head: null,
      });
    });

    it('names no branch for a pull request from a fork, whose main is not that of the repository', async () => {
      repository();

      expect(
        await new GitHubPullRequests(access).mergeabilityOf(at(9)),
      ).toMatchObject({ branch: null, base: 'main' });
    });

    it('says whether GitHub can merge it into its base, or does not know yet', async () => {
      repository();
      const pullRequests = new GitHubPullRequests(access);

      expect(await pullRequests.mergeabilityOf(at(8))).toEqual({
        state: 'open',
        mergeable: false,
        branch: 'spotlight/task_8',
        base: 'main',
        head: 'c'.repeat(40),
      });
      expect(await pullRequests.mergeabilityOf(at(6))).toEqual({
        state: 'open',
        mergeable: null,
        branch: null,
        base: null,
        head: 'abc1234',
      });
    });
  });

  describe('saying what changed', () => {
    const files = (from: number, count: number) =>
      Array.from({ length: count }, (_, at) => ({
        filename: `src/file-${from + at}.ts`,
      }));

    const changing = (pages: Record<number, unknown>) =>
      vi.stubGlobal('fetch', async (url: string) => {
        sent.push({ url, method: 'GET', body: {} });

        if (url.endsWith('/repos/acme/api')) {
          return answering(200, { default_branch: 'trunk' });
        }

        const page = Number(new URL(url).searchParams.get('page'));

        return page in pages
          ? answering(200, pages[page])
          : answering(404, { message: 'Not Found' });
      });

    // As GitHub answers: the files of the whole comparison, 300 at most, on its first page and on no other.
    const comparing = (all: readonly unknown[]) =>
      vi.stubGlobal('fetch', async (url: string) => {
        sent.push({ url, method: 'GET', body: {} });

        if (url.endsWith('/repos/acme/api')) {
          return answering(200, { default_branch: 'trunk' });
        }

        const page = Number(new URL(url).searchParams.get('page') ?? 1);

        return answering(
          200,
          page === 1
            ? { commits: [], files: all.slice(0, 300) }
            : { commits: [] },
        );
      });

    const changedOn = () =>
      new GitHubPullRequests(access).changedOn(
        WorkspaceId.of('ws_1'),
        Repository.of('acme/api'),
        'spotlight/task_1',
        null,
      );

    const changedIn = () =>
      new GitHubPullRequests(access).changedIn(
        WorkspaceId.of('ws_1'),
        Repository.of('acme/api'),
        PullRequestUrl.of('https://github.com/acme/api/pull/9'),
      );

    it('compares a branch with the default branch in one call', async () => {
      comparing(files(0, 299));

      const changed = await changedOn();

      expect(changed.paths).toHaveLength(299);
      expect(changed.paths[0]).toBe('src/file-0.ts');
      expect(changed.complete).toBe(true);
      expect(sentTo('/compare/trunk...spotlight/task_1')).toHaveLength(1);
    });

    it('says that a comparison may lack files once GitHub names as many as it does at most', async () => {
      comparing(files(0, 300));

      const changed = await changedOn();

      expect(changed.paths).toHaveLength(300);
      expect(changed.complete).toBe(false);
    });

    it('does not take an answer without a list of files for a branch without changes', async () => {
      vi.stubGlobal('fetch', async (url: string) =>
        answering(
          200,
          url.endsWith('/repos/acme/api')
            ? { default_branch: 'trunk' }
            : { commits: [] },
        ),
      );
      expect(await changedOn()).toEqual({ paths: [], complete: false });

      comparing([]);
      expect(await changedOn()).toEqual({ paths: [], complete: true });
    });

    it('names a file that moved under both its paths, once each', async () => {
      const moved = [
        { filename: 'src/b.ts', previous_filename: 'db/a.sql' },
        { filename: 'src/c.ts', previous_filename: 'src/b.ts' },
      ];
      const both = {
        paths: ['src/b.ts', 'db/a.sql', 'src/c.ts'],
        complete: true,
      };

      comparing(moved);
      expect(await changedOn()).toEqual(both);

      changing({ 1: moved });
      expect(await changedIn()).toEqual(both);
    });

    it('lists the files of a pull request, page after page', async () => {
      changing({ 1: files(0, 100), 2: files(100, 1) });

      const changed = await changedIn();

      expect(changed.paths).toHaveLength(101);
      expect(changed.complete).toBe(true);
      expect(sentTo('/repos/acme/api/pulls/9/files')).toHaveLength(2);
    });

    it('says that the files of a pull request may lack some at 3000, and asks for no more', async () => {
      changing(
        Object.fromEntries(
          Array.from({ length: 30 }, (_, at) => [at + 1, files(at * 100, 100)]),
        ),
      );

      const changed = await changedIn();

      expect(changed.paths).toHaveLength(3_000);
      expect(changed.complete).toBe(false);
      expect(sentTo('/pulls/9/files')).toHaveLength(30);
    });

    it('rejects a link that names no pull request', async () => {
      changing({});

      await expect(
        new GitHubPullRequests(access).changedIn(
          WorkspaceId.of('ws_1'),
          Repository.of('acme/api'),
          PullRequestUrl.of('https://github.com/acme/api'),
        ),
      ).rejects.toThrow(/is not a GitHub pull request/);
    });

    it('carries GitHub’s error', async () => {
      changing({});

      await expect(
        new GitHubPullRequests(access).changedOn(
          WorkspaceId.of('ws_1'),
          Repository.of('acme/api'),
          'spotlight/task_1',
          null,
        ),
      ).rejects.toThrow(/Not Found/);
    });
  });

  describe('finding the pull requests of a commit', () => {
    const SHA = '3f1c9a7e5b2d4c6f8a0e1b3d5c7f9a2e4b6d8c0f';

    const associating = (status: number, body: unknown) =>
      vi.stubGlobal('fetch', async (url: string) => {
        sent.push({ url, method: 'GET', body: {} });

        return answering(status, body);
      });

    it('lists each with its title and whether it merged', async () => {
      associating(200, [
        {
          number: 12,
          html_url: 'https://github.com/acme/api/pull/12',
          title: 'Tighten the claims',
          merged_at: '2026-11-14T09:00:00Z',
        },
        {
          number: 13,
          html_url: 'https://github.com/acme/api/pull/13',
          title: 'Try other claims',
          merged_at: null,
        },
        { title: 'No number' },
      ]);

      await expect(
        new GitHubPullRequests(access).ofCommit(
          WorkspaceId.of('ws_1'),
          Repository.of('acme/api'),
          SHA,
        ),
      ).resolves.toEqual([
        {
          number: 12,
          url: 'https://github.com/acme/api/pull/12',
          title: 'Tighten the claims',
          merged: true,
        },
        {
          number: 13,
          url: 'https://github.com/acme/api/pull/13',
          title: 'Try other claims',
          merged: false,
        },
      ]);
      expect(sent[0]?.url).toBe(
        `https://api.github.com/repos/acme/api/commits/${SHA}/pulls?per_page=100`,
      );
    });

    it('carries GitHub’s error', async () => {
      associating(422, { message: 'No commit found for SHA' });

      await expect(
        new GitHubPullRequests(access).ofCommit(
          WorkspaceId.of('ws_1'),
          Repository.of('acme/api'),
          SHA,
        ),
      ).rejects.toThrow(/No commit found/);
    });
  });
});
