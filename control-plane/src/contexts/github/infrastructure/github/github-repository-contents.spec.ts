import { BranchTakenError } from '@github/application/errors/branch-taken.error';
import { RepositoryFileUnwritableError } from '@github/application/errors/repository-file-unwritable.error';
import { RepositoryFolderTooLargeError } from '@github/application/errors/repository-folder-too-large.error';
import { RepositoryUnreachableError } from '@github/application/errors/repository-unreachable.error';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import { GitHubRepositoryContents } from '@github/infrastructure/github/github-repository-contents';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const JSON_OBJECT = z.record(z.string(), z.unknown());

const access = partial<RepositoryAccessPort>({
  credential: vi.fn(async () => ({
    username: 'x-access-token',
    password: 'tok_1',
  })),
});

const WORKSPACE = WorkspaceId.of('ws_1');

const PLATFORM = Repository.of('acme/platform');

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

const github = (
  over: {
    unreachable?: boolean;
    branchTaken?: boolean;
    head?: string;
    large?: boolean;
    linked?: boolean;
    forbidden?: { remaining: string };
  } = {},
) =>
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';

    sent.push({
      url,
      method,
      body:
        typeof init.body === 'string'
          ? JSON_OBJECT.parse(JSON.parse(init.body))
          : {},
    });

    if (url.endsWith('/commits/trunk') && over.forbidden) {
      return {
        ...answering(403, { message: 'Forbidden' }),
        headers: new Headers({
          'x-ratelimit-remaining': over.forbidden.remaining,
        }),
      };
    }
    if (url.endsWith('/repos/acme/platform')) {
      return over.unreachable
        ? answering(404, { message: 'Not Found' })
        : answering(200, { default_branch: 'trunk' });
    }
    if (url.endsWith('/commits/trunk')) {
      return answering(200, { sha: 'commit_1' });
    }
    if (url.includes('/contents/teams/core/delivery.tf?ref=commit_1')) {
      return answering(
        200,

        over.large
          ? { type: 'file', encoding: 'none', content: '', sha: 'blob_1' }
          : {
              type: 'file',
              path: over.linked ? 'elsewhere.tf' : 'teams/core/delivery.tf',
              encoding: 'base64',
              content: Buffer.from('key = "delivery"\n').toString('base64'),
              sha: 'blob_1',
            },
      );
    }
    if (url.endsWith('/git/blobs/blob_1')) {
      return answering(200, {
        content: Buffer.from('big = true\n').toString('base64'),
      });
    }
    if (url.endsWith('/contents/memory/core?ref=commit_1')) {
      return answering(200, [
        {
          type: 'file',
          name: 'queues.md',
          path: 'memory/core/queues.md',
          sha: 'blob_1',
        },
        {
          type: 'symlink',
          name: 'linked.md',
          path: 'memory/core/linked.md',
          sha: 'blob_2',
        },
        {
          type: 'dir',
          name: 'delivery',
          path: 'memory/core/delivery',
          sha: 'tree_9',
        },
      ]);
    }
    if (url.includes('/contents/')) {
      return answering(404, { message: 'Not Found' });
    }
    if (url.endsWith('/git/commits/commit_marked')) {
      return answering(200, {
        message: 'Remember: queues\n\nSpotlight-Memory-Proposals: set_1\n',
      });
    }
    if (url.includes('/git/commits/commit_sealed')) {
      return answering(200, {
        message:
          'build: terse\n\nSpotlight-Config-Change: pr_1 commit_0 tree_0',
        parents: [
          { sha: url.endsWith('_on_top') ? 'commit_sealed' : 'commit_0' },
        ],
        tree: { sha: url.endsWith('_amended') ? 'tree_theirs' : 'tree_0' },
      });
    }
    if (url.endsWith('/git/commits/commit_theirs')) {
      return answering(200, { message: 'Fix a typo' });
    }
    if (url.endsWith('/git/commits/commit_1')) {
      return answering(200, { tree: { sha: 'tree_1' } });
    }
    if (url.endsWith('/git/blobs') && method === 'POST') {
      return answering(201, { sha: `blob_${sent.length}` });
    }
    if (url.endsWith('/git/trees/tree_1')) {
      return answering(200, {
        tree: [
          { path: 'teams', type: 'tree', mode: '040000', sha: 'tree_teams' },
        ],
      });
    }
    if (url.endsWith('/git/trees/tree_teams')) {
      return answering(200, {
        tree: [
          { path: 'core', type: 'tree', mode: '040000', sha: 'tree_core' },
        ],
      });
    }
    if (url.endsWith('/git/trees/tree_core')) {
      return answering(200, {
        tree: [
          { path: 'delivery.tf', type: 'blob', mode: '100644', sha: 'b1' },
          { path: 'run.sh', type: 'blob', mode: '100755', sha: 'b2' },
          { path: 'linked.tf', type: 'blob', mode: '120000', sha: 'b3' },
        ],
      });
    }
    if (url.endsWith('/git/trees')) {
      return answering(201, { sha: 'tree_2' });
    }
    if (url.endsWith('/git/commits') && method === 'POST') {
      return answering(201, { sha: 'commit_2' });
    }
    if (url.endsWith('/git/refs') && method === 'POST') {
      return over.branchTaken
        ? answering(422, { message: 'Reference already exists' })
        : answering(201, { ref: 'refs/heads/x' });
    }
    if (url.includes('/git/ref/heads/')) {
      return answering(200, { object: { sha: over.head ?? 'commit_9' } });
    }
    if (url.includes('/git/refs/heads/') && method === 'PATCH') {
      return answering(200, { ref: 'refs/heads/x' });
    }

    return answering(500, { message: `unrouted ${method} ${url}` });
  });

const contents = () => new GitHubRepositoryContents(access);

describe('GitHubRepositoryContents', () => {
  beforeEach(() => {
    sent = [];
  });

  afterEach(() => vi.unstubAllGlobals());

  it('reads a file at the head of the default branch, saying which commit it read', async () => {
    github();

    expect(
      await contents().fileAt(WORKSPACE, PLATFORM, 'teams/core/delivery.tf'),
    ).toEqual({
      content: 'key = "delivery"\n',
      blobSha: 'blob_1',
      commit: 'commit_1',
      defaultBranch: 'trunk',
    });
  });

  it('names the latest commit of a branch, and none for a branch GitHub does not have', async () => {
    const asked = vi
      .fn<(url: string) => Promise<unknown>>()
      .mockResolvedValueOnce(answering(200, { object: { sha: 'tip_1' } }))
      .mockResolvedValueOnce(answering(404, { message: 'Not Found' }));
    vi.stubGlobal('fetch', asked);

    expect(await contents().tipOf(WORKSPACE, PLATFORM, 'release/2')).toBe(
      'tip_1',
    );
    expect(await contents().tipOf(WORKSPACE, PLATFORM, 'gone')).toBeNull();
    expect(asked.mock.calls[0]?.[0]).toContain(
      '/acme/platform/git/ref/heads/release/2',
    );
  });

  it('reads a file too large to inline through its blob', async () => {
    github({ large: true });

    expect(
      (await contents().fileAt(WORKSPACE, PLATFORM, 'teams/core/delivery.tf'))
        ?.content,
    ).toBe('big = true\n');
  });

  it('answers nothing for a file the repository does not have', async () => {
    github();

    expect(
      await contents().fileAt(WORKSPACE, PLATFORM, 'teams/none.tf'),
    ).toBeNull();
  });

  it('rejects a repository the installation cannot access', async () => {
    github({ unreachable: true });

    await expect(
      contents().fileAt(WORKSPACE, PLATFORM, 'teams/core/delivery.tf'),
    ).rejects.toBeInstanceOf(RepositoryUnreachableError);
  });

  it('commits files on top of the base and opens the branch on it', async () => {
    github();

    expect(
      await contents().committed(WORKSPACE, PLATFORM, {
        branch: 'spotlight/search-1',
        base: 'commit_1',
        replacing: null,
        message: 'Change build',
        deleting: [],
        mark: null,
        files: [
          { path: 'teams/core/delivery.tf', content: 'a\n' },
          { path: 'teams/core/prompts/build.md', content: 'b\n' },
        ],
      }),
    ).toBe('commit_2');

    const tree = sent.find((each) => each.url.endsWith('/git/trees'));
    const commit = sent.find(
      (each) => each.url.endsWith('/git/commits') && each.method === 'POST',
    );

    expect(tree?.body.base_tree).toBe('tree_1');
    expect(
      z
        .array(z.object({ path: z.string() }))
        .parse(tree?.body.tree ?? [])
        .map((each) => each.path),
    ).toEqual(['teams/core/delivery.tf', 'teams/core/prompts/build.md']);
    expect(commit?.body).toEqual({
      message: 'Change build',
      tree: 'tree_2',
      parents: ['commit_1'],
    });
    expect(sent.find((each) => each.url.endsWith('/git/refs'))?.body).toEqual({
      ref: 'refs/heads/spotlight/search-1',
      sha: 'commit_2',
    });
  });

  it('moves a branch onto the new commit only from the commit Spotlight last wrote there', async () => {
    github({ branchTaken: true, head: 'commit_mine' });

    await contents().committed(WORKSPACE, PLATFORM, {
      branch: 'spotlight/search-1',
      base: 'commit_1',
      replacing: 'commit_mine',
      message: 'Change build',
      deleting: [],
      mark: null,
      files: [{ path: 'teams/core/delivery.tf', content: 'a\n' }],
    });

    expect(sent.find((each) => each.method === 'PATCH')).toMatchObject({
      url: 'https://api.github.com/repos/acme/platform/git/refs/heads/spotlight/search-1',
      body: { sha: 'commit_2', force: true },
    });
  });

  it('moves a branch from a head whose message carries the same mark, and ends its own message with the mark', async () => {
    github({ branchTaken: true, head: 'commit_marked' });

    await contents().committed(WORKSPACE, PLATFORM, {
      branch: 'spotlight/memory-1',
      base: 'commit_1',
      replacing: null,
      message: 'Remember: queues',
      files: [{ path: 'memory/core/queues.md', content: 'a\n' }],
      deleting: ['memory/core/old.md'],
      mark: { line: 'Spotlight-Memory-Proposals: set_1', sealed: false },
    });

    expect(
      sent.find(
        (each) => each.url.endsWith('/git/commits') && each.method === 'POST',
      )?.body.message,
    ).toBe('Remember: queues\n\nSpotlight-Memory-Proposals: set_1');
    expect(sent.find((each) => each.method === 'PATCH')).toMatchObject({
      body: { sha: 'commit_2', force: true },
    });
  });

  it('does not move a branch whose head carries no mark or another one', async () => {
    for (const mark of [
      'Spotlight-Memory-Proposals: set_1',
      'Spotlight-Memory-Proposals: set_2',
    ]) {
      sent = [];
      github({
        branchTaken: true,
        head: mark.endsWith('set_1') ? 'commit_theirs' : 'commit_marked',
      });

      await expect(
        contents().committed(WORKSPACE, PLATFORM, {
          branch: 'spotlight/memory-1',
          base: 'commit_1',
          replacing: null,
          message: 'Remember: queues',
          files: [{ path: 'memory/core/queues.md', content: 'a\n' }],
          deleting: [],
          mark: { line: mark, sealed: false },
        }),
      ).rejects.toBeInstanceOf(BranchTakenError);
      expect(sent.some((each) => each.method === 'PATCH')).toBe(false);
    }
  });

  const sealedOnto = (head: string, mark: string) => {
    sent = [];
    github({ branchTaken: true, head });

    return contents().committed(WORKSPACE, PLATFORM, {
      branch: 'spotlight/search-1-terse',
      base: 'commit_1',
      replacing: null,
      message: 'build: terse',
      files: [{ path: 'teams/core/delivery.tf', content: 'a\n' }],
      deleting: [],
      mark: { line: mark, sealed: true },
    });
  };

  it('moves a branch from its own sealed commit, and names the parent and the tree of the new one', async () => {
    await sealedOnto('commit_sealed', 'Spotlight-Config-Change: pr_1');

    expect(
      sent.find(
        (each) => each.url.endsWith('/git/commits') && each.method === 'POST',
      )?.body.message,
    ).toBe('build: terse\n\nSpotlight-Config-Change: pr_1 commit_1 tree_2');
    expect(sent.find((each) => each.method === 'PATCH')).toMatchObject({
      body: { sha: 'commit_2', force: true },
    });
  });

  it.each([
    { head: 'commit_sealed', isMarked: true },
    { head: 'commit_sealed_on_top', isMarked: false },
    { head: 'commit_sealed_amended', isMarked: false },
    { head: 'commit_theirs', isMarked: false },
  ])(
    'names the head of a branch and whether its own seal is on it: $head',
    async ({ head, isMarked }) => {
      github({ branchTaken: true, head });

      expect(
        await contents().headOfBranch(
          WORKSPACE,
          PLATFORM,
          'spotlight/search-1-terse',
          { line: 'Spotlight-Config-Change: pr_1', sealed: true },
        ),
      ).toEqual({ commit: head, isMarked });
    },
  );

  it('hands out the new commit before the branch moves, and moves nothing when that fails', async () => {
    github();

    const movedWhenKept: boolean[] = [];
    const committed = (keep: (commit: string) => Promise<void>) =>
      contents().committed(
        WORKSPACE,
        PLATFORM,
        {
          branch: 'spotlight/search-1-terse',
          base: 'commit_1',
          replacing: null,
          message: 'build: terse',
          files: [{ path: 'teams/core/delivery.tf', content: 'a\n' }],
          deleting: [],
          mark: null,
        },
        keep,
      );
    const hasMoved = () => sent.some((each) => each.url.includes('/git/refs'));

    await expect(
      committed(async (commit) => {
        expect(commit).toBe('commit_2');
        throw new Error('Another took over');
      }),
    ).rejects.toThrow('Another took over');
    expect(hasMoved()).toBe(false);

    await committed(async () => {
      movedWhenKept.push(hasMoved());
    });

    expect(movedWhenKept).toEqual([false]);
    expect(hasMoved()).toBe(true);
  });

  it.each([
    ['is another change’s', 'commit_sealed', 'pr_2'],
    [
      'somebody amended, with its message as it was',
      'commit_sealed_amended',
      'pr_1',
    ],
    [
      'somebody put on top, with the same message',
      'commit_sealed_on_top',
      'pr_1',
    ],
    ['says nothing of it', 'commit_theirs', 'pr_1'],
  ])('does not move a branch whose head %s', async (_, head, id) => {
    await expect(
      sealedOnto(head, `Spotlight-Config-Change: ${id}`),
    ).rejects.toBeInstanceOf(BranchTakenError);
    expect(sent.some((each) => each.method === 'PATCH')).toBe(false);
  });

  it('lists the files right inside a folder, with no text for one that is not a regular file, and leaves out folders', async () => {
    github();

    expect(
      await contents().filesIn(WORKSPACE, PLATFORM, 'memory/core', 'commit_1'),
    ).toEqual([
      { name: 'queues.md', content: 'big = true\n' },
      { name: 'linked.md', content: null },
    ]);
    expect(
      await contents().filesIn(WORKSPACE, PLATFORM, 'memory/gone', 'commit_1'),
    ).toEqual([]);
  });

  it('does not move a branch that has commits Spotlight did not write', async () => {
    github({ branchTaken: true, head: 'commit_theirs' });

    await expect(
      contents().committed(WORKSPACE, PLATFORM, {
        branch: 'spotlight/search-1',
        base: 'commit_1',
        replacing: 'commit_mine',
        message: 'Change build',
        deleting: [],
        mark: null,
        files: [{ path: 'teams/core/delivery.tf', content: 'a\n' }],
      }),
    ).rejects.toBeInstanceOf(BranchTakenError);
    expect(sent.some((each) => each.method === 'PATCH')).toBe(false);
  });

  it('keeps an executable file executable and rejects a symbolic link', async () => {
    github();

    await contents().committed(WORKSPACE, PLATFORM, {
      branch: 'spotlight/search-1',
      base: 'commit_1',
      replacing: null,
      message: 'Change build',
      deleting: [],
      mark: null,
      files: [
        { path: 'teams/core/run.sh', content: 'a\n' },
        { path: 'teams/core/new.md', content: 'b\n' },
      ],
    });

    expect(
      sent.find((each) => each.url.endsWith('/git/trees'))?.body.tree,
    ).toMatchObject([
      { path: 'teams/core/run.sh', mode: '100755' },
      { path: 'teams/core/new.md', mode: '100644' },
    ]);
    await expect(
      contents().committed(WORKSPACE, PLATFORM, {
        branch: 'spotlight/search-1',
        base: 'commit_1',
        replacing: null,
        message: 'Change build',
        deleting: [],
        mark: null,
        files: [{ path: 'teams/core/linked.tf', content: 'a\n' }],
      }),
    ).rejects.toBeInstanceOf(RepositoryFileUnwritableError);

    github({ linked: true });
    await expect(
      contents().fileAt(WORKSPACE, PLATFORM, 'teams/core/delivery.tf'),
    ).rejects.toBeInstanceOf(RepositoryFileUnwritableError);
  });

  it('says whether an upstream error is worth trying again', async () => {
    github({ forbidden: { remaining: '12' } });

    await expect(
      contents().fileAt(WORKSPACE, PLATFORM, 'teams/core/delivery.tf'),
    ).rejects.toMatchObject({ status: 403, retryable: false });

    github({ forbidden: { remaining: '0' } });

    await expect(
      contents().fileAt(WORKSPACE, PLATFORM, 'teams/core/delivery.tf'),
    ).rejects.toMatchObject({ status: 403, retryable: true });
  });
});

// A repository of `files` regular files, `spotlight.tf` at its root among them, at one commit; counts every call to GitHub.
const repositoryOf = (files: number, folder = '', truncated = false) => {
  const commit = 'a'.repeat(40);
  const calls: string[] = [];
  let inFlight = 0;
  let mostInFlight = 0;
  const prefix = folder ? `${folder}/` : '';
  const tree = [
    {
      path: `${prefix}spotlight.tf`,
      type: 'blob',
      mode: '100644',
      sha: 'f'.repeat(40),
    },
    ...Array.from({ length: files - 1 }, (_, at) => ({
      path: `${prefix}src/file-${at}.ts`,
      type: 'blob',
      mode: '100644',
      sha: at.toString(16).padStart(40, '0'),
    })),
    { path: 'linked.tf', type: 'blob', mode: '120000', sha: 'e'.repeat(40) },
  ];

  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url);

    if (url.endsWith('/repos/acme/platform')) {
      return answering(200, { default_branch: 'trunk' });
    }
    if (url.endsWith('/commits/trunk')) {
      return answering(200, { sha: commit });
    }
    if (url.includes('/contents/')) {
      return answering(200, {
        type: 'file',
        path: `${prefix}spotlight.tf`,
        encoding: 'base64',
        content: Buffer.from('key = "delivery"\n').toString('base64'),
        sha: 'f'.repeat(40),
      });
    }
    if (url.includes(`/git/trees/${commit}`)) {
      return answering(200, { tree, truncated });
    }
    if (url.includes('/git/blobs/')) {
      inFlight += 1;
      mostInFlight = Math.max(mostInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;

      return answering(200, {
        content: Buffer.from('export {};\n').toString('base64'),
      });
    }

    return answering(500, { message: `unrouted ${url}` });
  });

  return { calls, mostInFlight: () => mostInFlight };
};

describe('reading a station config and its folder, as the source drift check does', () => {
  afterEach(() => vi.unstubAllGlobals());

  // The drift check reads the file, then every file in its folder, with a limit of 200.
  const check = async (
    reader: GitHubRepositoryContents,
    folder: string,
    limit?: number,
  ) => {
    const file = await reader.fileAt(
      WORKSPACE,
      PLATFORM,
      folder ? `${folder}/spotlight.tf` : 'spotlight.tf',
    );

    return reader.filesUnder(
      WORKSPACE,
      PLATFORM,
      folder,
      file?.commit ?? '',
      limit,
    );
  };

  it('reads none of the 600 files of a repository whose config sits at its root, where it once read each', async () => {
    const github = repositoryOf(600);
    const reader = contents();

    // Without a limit, as before: 3 calls for the file, 1 for the tree and 600 blobs.
    expect(await check(reader, '')).toHaveLength(600);
    expect(github.calls).toHaveLength(604);

    github.calls.length = 0;
    await expect(check(contents(), '', 200)).rejects.toBeInstanceOf(
      RepositoryFolderTooLargeError,
    );
    expect(github.calls).toHaveLength(4);
    expect(github.calls.filter((url) => url.includes('/git/blobs/'))).toEqual(
      [],
    );
  });

  it('reads a folder once per commit, a few blobs at a time, and asks only for the head when checked again', async () => {
    const github = repositoryOf(71, 'spotlight');
    const reader = contents();

    expect(await check(reader, 'spotlight', 200)).toHaveLength(71);
    expect(github.calls).toHaveLength(75);
    expect(github.mostInFlight()).toBeLessThanOrEqual(8);

    github.calls.length = 0;
    expect(await check(reader, 'spotlight', 200)).toHaveLength(71);
    expect(github.calls).toEqual([
      'https://api.github.com/repos/acme/platform',
      'https://api.github.com/repos/acme/platform/commits/trunk',
    ]);
  });

  it('lists every path of the repository after that, links among them, without another call', async () => {
    const github = repositoryOf(3, 'spotlight');
    const reader = contents();

    await check(reader, 'spotlight');
    github.calls.length = 0;

    expect(await reader.pathsAt(WORKSPACE, PLATFORM, 'a'.repeat(40))).toEqual([
      { path: 'spotlight/spotlight.tf', isLink: false },
      { path: 'spotlight/src/file-0.ts', isLink: false },
      { path: 'spotlight/src/file-1.ts', isLink: false },
      { path: 'linked.tf', isLink: true },
    ]);
    expect(github.calls).toEqual([]);
  });

  it('lists no paths when GitHub leaves some out', async () => {
    repositoryOf(3, 'spotlight', true);

    expect(
      await contents().pathsAt(WORKSPACE, PLATFORM, 'a'.repeat(40)),
    ).toBeNull();
  });

  it('keeps what one workspace read from another', async () => {
    const github = repositoryOf(3, 'spotlight');
    const reader = contents();

    await check(reader, 'spotlight');
    github.calls.length = 0;
    await reader.filesUnder(
      WorkspaceId.of('ws_2'),
      PLATFORM,
      'spotlight',
      'a'.repeat(40),
    );

    expect(github.calls).toHaveLength(4);
  });
});

describe('a repository GitHub refuses while it limits Spotlight', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is limited, not unreachable', async () => {
    vi.stubGlobal('fetch', async () => ({
      ...answering(403, {
        message: 'You have exceeded a secondary rate limit.',
      }),
      headers: new Headers({ 'retry-after': '30' }),
    }));

    await expect(
      contents().fileAt(WORKSPACE, PLATFORM, 'teams/core/delivery.tf'),
    ).rejects.toBeInstanceOf(UpstreamLimitError);
  });

  it('is unreachable when GitHub refuses it for access', async () => {
    vi.stubGlobal('fetch', async () => ({
      ...answering(403, { message: 'Resource not accessible by integration' }),
      headers: new Headers(),
    }));

    await expect(
      contents().fileAt(WORKSPACE, PLATFORM, 'teams/core/delivery.tf'),
    ).rejects.toBeInstanceOf(RepositoryUnreachableError);
  });
});
