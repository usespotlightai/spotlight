import { GitHubPullRequestReviews } from '@github/infrastructure/github/github-pull-request-reviews';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { itemAt } from '@shared-kernel/domain/item-at';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('node:timers/promises', () => ({ setTimeout: async () => undefined }));

const JSON_OBJECT = z.record(z.string(), z.unknown());

interface SentRequest {
  readonly url: string;
  readonly method: string;
  readonly token: string;
  readonly body: Record<string, unknown> | null;
}

const ON = {
  workspaceId: WorkspaceId.of('ws_1'),
  pullRequest: PullRequestUrl.of('https://github.com/acme/web/pull/7'),
  by: { kind: 'person' as const, userId: UserId.of('user_ada'), name: 'Ada' },
};

const answering = (
  reply: (request: SentRequest) => { status: number; body: unknown },
) => {
  const requests: SentRequest[] = [];

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const request: SentRequest = {
        url,
        method: init.method ?? 'GET',
        token: (new Headers(init.headers).get('authorization') ?? '').replace(
          'Bearer ',
          '',
        ),
        body:
          typeof init.body === 'string'
            ? JSON_OBJECT.parse(JSON.parse(init.body))
            : null,
      };
      requests.push(request);
      const { status, body } = reply(request);

      return new Response(JSON.stringify(body), { status });
    }),
  );

  return requests;
};

const reviews = (personal: string | null) =>
  new GitHubPullRequestReviews(
    {
      credential: async () => ({ username: 'x-access-token', password: 'app' }),
    },
    { tokenFor: async () => personal },
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

const ON_HEAD = { commit: 'abc123', otherwiseOn: null, placesLines: true };

const COMMENTS = [
  {
    path: 'src/a.ts',
    side: 'new' as const,
    line: 3,
    startLine: 1,
    body: 'Rename',
  },
  {
    path: 'src/b.ts',
    side: 'old' as const,
    line: 8,
    startLine: null,
    body: 'Why remove?',
  },
];

const FILES = [
  {
    filename: 'src/a.ts',
    patch: '@@ -1,2 +1,3 @@\n+one\n+two\n three\n-gone',
  },
  { filename: 'src/b.ts', patch: '@@ -8,1 +8,0 @@\n-removed' },
];

const isFiles = (url: string) => url.includes('/files');

describe('GitHubPullRequestReviews', () => {
  it('submits an agent’s review as the app, without a byline, requesting no token from anyone', async () => {
    const tokenFor = vi.fn(async () => 'personal');
    const requests = answering(({ url, method }) =>
      method === 'GET' && url.endsWith('/pulls/7')
        ? { status: 200, body: { head: { sha: 'abc123' } } }
        : method === 'POST'
          ? { status: 200, body: { id: 900, html_url: 'r' } }
          : { status: 200, body: [] },
    );

    await new GitHubPullRequestReviews(
      {
        credential: async () => ({
          username: 'x-access-token',
          password: 'app',
        }),
      },
      { tokenFor },
    ).submit({
      ...ON,
      by: { kind: 'spotlight' },
      event: 'comment',
      body: 'One thing',
      ...ON_HEAD,
      comments: [],
      onFiles: [],
    });

    const posted = requests.find((each) => each.method === 'POST');
    expect(tokenFor).not.toHaveBeenCalled();
    expect(posted?.token).toBe('app');
    expect(posted?.body?.body).toBe('One thing');
  });

  it('submits a review as the person, on the commit it is told', async () => {
    const requests = answering(({ url, method }) => {
      if (method === 'GET' && url.endsWith('/pulls/7')) {
        return { status: 200, body: { head: { sha: 'abc123' } } };
      }
      if (isFiles(url)) {
        return { status: 200, body: FILES };
      }
      if (method === 'POST') {
        return { status: 200, body: { id: 900, html_url: 'r' } };
      }
      return {
        status: 200,
        body: [
          {
            id: 12,
            html_url: 'c12',
            path: 'src/b.ts',
            line: 8,
            side: 'LEFT',
            body: 'Why remove?',
          },
          {
            id: 11,
            html_url: 'c11',
            path: 'src/a.ts',
            line: 3,
            side: 'RIGHT',
            body: 'Rename',
          },
        ],
      };
    });

    const submitted = await reviews('personal').submit({
      ...ON,
      event: 'request-changes',
      body: 'Two things',
      ...ON_HEAD,
      comments: COMMENTS,
      onFiles: [],
    });

    const posted = requests.find((each) => each.method === 'POST');
    expect(posted?.url).toBe(
      'https://api.github.com/repos/acme/web/pulls/7/reviews',
    );
    expect(posted?.token).toBe('personal');
    expect(posted?.body).toEqual({
      commit_id: 'abc123',
      event: 'REQUEST_CHANGES',
      body: 'Two things',
      comments: [
        {
          path: 'src/a.ts',
          line: 3,
          side: 'RIGHT',
          start_line: 1,
          start_side: 'RIGHT',
          body: 'Rename',
        },
        { path: 'src/b.ts', line: 8, side: 'LEFT', body: 'Why remove?' },
      ],
    });
    expect(submitted).toEqual({
      githubId: 900,
      postedAs: 'request-changes',
      comments: [
        { id: 11, url: 'c11' },
        { id: 12, url: 'c12' },
      ],
    });
  });

  it('leaves one review on GitHub where the person’s token posts it and then may not read it', async () => {
    const requests = answering(({ url, method, token }) => {
      if (method === 'POST') {
        return { status: 200, body: { id: 900, html_url: 'r' } };
      }
      if (isFiles(url)) {
        return { status: 200, body: FILES };
      }
      if (url.includes('/reviews/900/comments')) {
        return token === 'personal'
          ? { status: 404, body: { message: 'Not Found' } }
          : { status: 200, body: [] };
      }

      return { status: 200, body: { head: { sha: 'abc123' } } };
    });

    await reviews('personal').submit({
      ...ON,
      ...ON_HEAD,
      event: 'approve',
      body: 'Good',
      comments: COMMENTS,
      onFiles: [],
    });

    expect(
      requests
        .filter((each) => each.method === 'POST')
        .map((each) => [each.token, each.body?.event]),
    ).toEqual([['personal', 'APPROVE']]);
  });

  describe('where GitHub took the review but does not list its comments', () => {
    const submittedWhereListing = async (
      listing: () => { status: number; body: unknown },
    ) => {
      const requests = answering(({ url, method }) => {
        if (method === 'POST') {
          return { status: 200, body: { id: 900, html_url: 'r' } };
        }
        if (isFiles(url)) {
          return { status: 200, body: FILES };
        }

        return url.includes('/reviews/900/comments')
          ? listing()
          : { status: 200, body: { head: { sha: 'abc123' } } };
      });
      const submitted = await reviews('personal').submit({
        ...ON,
        ...ON_HEAD,
        event: 'approve',
        body: 'Good',
        comments: COMMENTS,
        onFiles: [],
      });

      return {
        submitted,
        posts: requests.filter((each) => each.method === 'POST').length,
      };
    };

    it.each([401, 403, 404, 410, 422, 500, 502])(
      'posts it once and knows no links when the listing answers %i',
      async (status) => {
        const { submitted, posts } = await submittedWhereListing(() => ({
          status,
          body: { message: 'No' },
        }));

        expect(posts).toBe(1);
        expect(submitted).toEqual({
          githubId: 900,
          postedAs: 'approve',
          comments: [null, null],
        });
      },
    );

    it('posts it once when the listing breaks off or is no list', async () => {
      const brokenOff = await submittedWhereListing(() => {
        throw new TypeError('fetch failed');
      });
      const noList = await submittedWhereListing(() => ({
        status: 200,
        body: {},
      }));

      expect(brokenOff.posts).toBe(1);
      expect(brokenOff.submitted.comments).toEqual([null, null]);
      expect(noList.posts).toBe(1);
      expect(noList.submitted.comments).toEqual([null, null]);
    });

    it('asks for the listing again where GitHub fails in passing', async () => {
      const answers = [502, 200];
      const { submitted, posts } = await submittedWhereListing(() => ({
        status: answers.shift() ?? 200,
        body: [
          {
            id: 11,
            html_url: 'c11',
            path: 'src/a.ts',
            line: 3,
            body: 'Rename',
          },
        ],
      }));

      expect(posts).toBe(1);
      expect(submitted.comments).toEqual([{ id: 11, url: 'c11' }, null]);
    });
  });

  it('folds the comments into the review where GitHub will not place them on lines', async () => {
    const requests = answering(({ url, method, body }) => {
      if (isFiles(url)) {
        return { status: 200, body: FILES };
      }
      if (method === 'GET') {
        return { status: 200, body: { head: { sha: 'abc123' } } };
      }
      const comments = body?.comments;

      return Array.isArray(comments) && comments.length > 0
        ? { status: 422, body: { message: 'Line could not be resolved' } }
        : { status: 200, body: { id: 901, html_url: 'r' } };
    });

    const submitted = await reviews('personal').submit({
      ...ON,
      event: 'comment',
      body: '',
      ...ON_HEAD,
      comments: COMMENTS,
      onFiles: [],
    });

    const folded = itemAt(requests, 2);
    expect(folded?.body?.comments).toEqual([]);
    expect(folded?.body?.body).toContain('`src/a.ts` lines 1–3');
    expect(folded?.body?.body).toContain('`src/b.ts` line 8');
    expect(folded?.body?.body).toContain('Why remove?');
    expect(submitted).toEqual({
      githubId: 901,
      postedAs: 'comment',
      comments: [null, null],
    });
  });

  it('posts one review that requests changes and holds the comments on whole files, on no line', async () => {
    const requests = answering(({ url, method }) => {
      if (isFiles(url)) {
        return { status: 200, body: FILES };
      }
      if (method === 'GET' && url.endsWith('/pulls/7')) {
        return { status: 200, body: { head: { sha: 'abc123' } } };
      }
      if (method === 'POST') {
        return { status: 200, body: { id: 904, html_url: 'r' } };
      }
      return { status: 200, body: [] };
    });

    const submitted = await reviews('personal').submit({
      ...ON,
      event: 'request-changes',
      body: 'Two things',
      ...ON_HEAD,
      comments: [],
      onFiles: [{ path: 'src/a.ts', body: 'Split this file' }],
    });

    const posted = requests.filter((each) => each.method === 'POST');
    expect(posted).toHaveLength(1);
    expect(posted[0]?.url).toMatch(/\/pulls\/7\/reviews$/);
    expect(posted[0]?.body).toMatchObject({
      event: 'REQUEST_CHANGES',
      comments: [],
    });
    expect(posted[0]?.body?.body).toBe(
      'Two things\n\n---\n\n**`src/a.ts`**\n\nSplit this file',
    );
    expect(requests.some((each) => isFiles(each.url))).toBe(false);
    expect(submitted).toEqual({
      githubId: 904,
      postedAs: 'request-changes',
      comments: [],
    });
  });

  it('matches a comment GitHub lists without its line, as the review’s own listing does', async () => {
    answering(({ url, method }) => {
      if (isFiles(url)) {
        return { status: 200, body: FILES };
      }
      if (method === 'GET' && url.endsWith('/pulls/7')) {
        return { status: 200, body: { head: { sha: 'abc123' } } };
      }
      if (method === 'POST') {
        return { status: 200, body: { id: 903, html_url: 'r' } };
      }
      return {
        status: 200,
        body: [
          {
            id: 31,
            html_url: 'c31',
            path: 'src/a.ts',
            position: 3,
            body: '**Ada** via Spotlight:\n\nRename',
          },
        ],
      };
    });

    const submitted = await reviews(null).submit({
      ...ON,
      event: 'comment',
      body: '',
      ...ON_HEAD,
      comments: [COMMENTS[0]],
      onFiles: [],
    });

    expect(submitted.comments).toEqual([{ id: 31, url: 'c31' }]);
  });

  it('places the comments the pull request shows on their lines, and folds the rest into the review', async () => {
    const requests = answering(({ url, method }) => {
      if (isFiles(url)) {
        return { status: 200, body: FILES };
      }
      if (method === 'GET' && url.endsWith('/pulls/7')) {
        return { status: 200, body: { head: { sha: 'abc123' } } };
      }
      if (method === 'POST') {
        return { status: 200, body: { id: 902, html_url: 'r' } };
      }
      return {
        status: 200,
        body: [
          {
            id: 21,
            html_url: 'c21',
            path: 'src/a.ts',
            line: 3,
            side: 'RIGHT',
            body: 'Rename',
          },
        ],
      };
    });

    const submitted = await reviews('personal').submit({
      ...ON,
      event: 'comment',
      body: 'Two things',
      ...ON_HEAD,
      comments: [
        COMMENTS[0],
        {
          path: 'src/tests/a.test.ts',
          side: 'new',
          line: 14,
          startLine: null,
          body: 'No test covers this',
        },
      ],
      onFiles: [],
    });

    const posted = requests.filter((each) => each.method === 'POST');
    expect(posted).toHaveLength(1);
    expect(posted[0]?.body?.comments).toEqual([
      expect.objectContaining({ path: 'src/a.ts', line: 3, start_line: 1 }),
    ]);
    expect(posted[0]?.body?.body).toContain('Two things');
    expect(posted[0]?.body?.body).toContain('`src/tests/a.test.ts` line 14');
    expect(posted[0]?.body?.body).not.toContain('`src/a.ts`');
    expect(submitted).toMatchObject({
      githubId: 902,
      comments: [{ id: 21, url: 'c21' }, null],
    });
  });

  it('comments, saying its review event, where GitHub rejects that event on the app’s own pull request', async () => {
    const requests = answering(({ url, method, body }) => {
      if (isFiles(url)) {
        return { status: 200, body: FILES };
      }
      if (method === 'GET' && url.endsWith('/pulls/7')) {
        return { status: 200, body: { head: { sha: 'abc123' } } };
      }
      if (method === 'POST') {
        return body?.event === 'REQUEST_CHANGES'
          ? {
              status: 422,
              body: {
                message: 'Unprocessable Entity',
                errors: [
                  'Review Can not request changes on your own pull request',
                ],
              },
            }
          : { status: 200, body: { id: 904, html_url: 'r' } };
      }
      return { status: 200, body: [] };
    });

    const submitted = await reviews(null).submit({
      ...ON,
      by: { kind: 'spotlight' },
      event: 'request-changes',
      body: 'The rename is backwards.',
      ...ON_HEAD,
      comments: [],
      onFiles: [],
    });

    const posted = requests.filter((each) => each.method === 'POST');
    expect(posted.map((each) => each.body?.event)).toEqual([
      'REQUEST_CHANGES',
      'COMMENT',
    ]);
    expect(posted[1]?.body?.body).toBe(
      '**Requests changes.**\n\nThe rename is backwards.',
    );
    expect(submitted).toMatchObject({ githubId: 904, postedAs: 'comment' });
  });

  const refusing = (
    refused: (body: Record<string, unknown>) => string | null,
  ) =>
    answering(({ url, method, body }) => {
      if (method === 'GET') {
        return isFiles(url)
          ? { status: 200, body: FILES }
          : { status: 200, body: [] };
      }
      const why = body ? refused(body) : null;

      return why === null
        ? { status: 200, body: { id: 905, html_url: 'r' } }
        : { status: 422, body: { message: why } };
    });

  const EARLIER = { commit: 'b1', otherwiseOn: 'c1', placesLines: false };

  it('keeps every comment in the review where its lines are not those of the head', async () => {
    const requests = refusing(() => null);

    const submitted = await reviews('personal').submit({
      ...ON,
      ...EARLIER,
      event: 'comment',
      body: 'Two things',
      comments: COMMENTS,
      onFiles: [],
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.body).toMatchObject({ commit_id: 'b1', comments: [] });
    expect(requests[0]?.body?.body).toContain('`src/a.ts` lines 1–3');
    expect(requests[0]?.body?.body).toContain('`src/b.ts` line 8');
    expect(submitted.comments).toEqual([null, null]);
  });

  it('posts once more on the head where the pull request no longer has the commit, and says the same', async () => {
    const requests = refusing((body) =>
      body.commit_id === 'b1' ? 'No commit found' : null,
    );

    const submitted = await reviews('personal').submit({
      ...ON,
      ...EARLIER,
      event: 'request-changes',
      body: 'Two things',
      comments: COMMENTS,
      onFiles: [],
    });

    expect(requests.map((each) => each.body?.commit_id)).toEqual(['b1', 'c1']);
    expect(requests[1]?.body).toEqual({
      ...requests[0]?.body,
      commit_id: 'c1',
    });
    expect(submitted.postedAs).toBe('request-changes');
  });

  it('comments on the head where both the commit is gone and the pull request is the reviewer’s own', async () => {
    const requests = refusing((body) =>
      body.commit_id === 'b1'
        ? 'No commit found'
        : body.event === 'COMMENT'
          ? null
          : 'Can not request changes on your own pull request',
    );

    const submitted = await reviews('personal').submit({
      ...ON,
      ...EARLIER,
      event: 'request-changes',
      body: 'Two things',
      comments: [],
      onFiles: [],
    });

    expect(requests[requests.length - 1]?.body).toMatchObject({
      commit_id: 'c1',
      event: 'COMMENT',
      body: '**Requests changes.**\n\nTwo things',
    });
    expect(submitted.postedAs).toBe('comment');
  });

  it('gives up where GitHub takes the review on neither commit', async () => {
    const requests = refusing(() => 'No commit found');

    await expect(
      reviews('personal').submit({
        ...ON,
        ...EARLIER,
        event: 'comment',
        body: 'Two things',
        comments: [],
        onFiles: [],
      }),
    ).rejects.toThrow(UpstreamError);
    expect(requests).toHaveLength(2);
  });

  it('reads the head of the pull request as the person', async () => {
    const requests = answering(() => ({
      status: 200,
      body: { head: { sha: 'abc123' } },
    }));

    expect(await reviews('personal').headOf(ON)).toBe('abc123');
    expect(requests).toEqual([
      expect.objectContaining({
        url: 'https://api.github.com/repos/acme/web/pulls/7',
        token: 'personal',
      }),
    ]);
  });

  it('acts as Spotlight, naming the person, where their own token is not accepted', async () => {
    const requests = answering(({ token }) =>
      token === 'personal'
        ? { status: 403, body: { message: 'Resource not accessible' } }
        : { status: 201, body: { id: 555, html_url: 'c555' } },
    );

    const posted = await reviews('personal').reply({
      ...ON,
      to: 77,
      body: 'Done',
    });

    expect(requests.map((each) => each.token)).toEqual(['personal', 'app']);
    expect(requests[1]?.url).toBe(
      'https://api.github.com/repos/acme/web/pulls/7/comments/77/replies',
    );
    expect(requests[1]?.body).toEqual({
      body: '**Ada** via Spotlight:\n\nDone',
    });
    expect(posted).toEqual({ id: 555, url: 'c555' });
  });

  it('acts as Spotlight where the person never signed in with GitHub', async () => {
    const requests = answering(() => ({ status: 200, body: {} }));

    await reviews(null).edit({ ...ON, commentId: 77, body: 'Clearer' });

    expect(requests).toEqual([
      {
        url: 'https://api.github.com/repos/acme/web/pulls/comments/77',
        method: 'PATCH',
        token: 'app',
        body: { body: '**Ada** via Spotlight:\n\nClearer' },
      },
    ]);
  });

  it('counts deleting a comment GitHub no longer has as done', async () => {
    answering(() => ({ status: 404, body: {} }));

    await expect(
      reviews(null).remove({ ...ON, commentId: 77 }),
    ).resolves.toBeUndefined();
  });

  it('passes on any other upstream error', async () => {
    answering(() => ({ status: 500, body: { message: 'Server Error' } }));

    await expect(
      reviews('personal').edit({ ...ON, commentId: 77, body: 'x' }),
    ).rejects.toThrow(UpstreamError);
  });
});
