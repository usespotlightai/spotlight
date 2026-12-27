import { githubComments } from '@github/infrastructure/github/github-comments.fake-spec';
import { GitHubPullRequestComments } from '@github/infrastructure/github/github-pull-request-comments';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const MARKER = '<!-- spotlight:change-stack -->';

const APP = { user: { type: 'Bot' } };

const answering = (
  existing: { id: number; body: string; user?: { type: string } }[],
) => {
  const requests: { url: string; method: string; body: unknown }[] = [];
  const fetch = async (
    path: string,
    _token: string,
    init: RequestInit = {},
  ) => {
    requests.push({
      url: `https://api.github.com${path}`,
      method: init.method ?? 'GET',
      body:
        typeof init.body === 'string'
          ? (JSON.parse(init.body) as unknown)
          : null,
    });
    return (init.method ?? 'GET') === 'GET'
      ? new Response(JSON.stringify(existing), { status: 200 })
      : new Response('{}', { status: 201 });
  };

  const comments = new GitHubPullRequestComments(
    {
      credential: async () => ({ username: 'x-access-token', password: 'tok' }),
    },
    fetch,
  );

  return { requests, comments };
};

const upsert = (comments: GitHubPullRequestComments) =>
  comments.upsert({
    workspaceId: WorkspaceId.of('ws_1'),
    repository: Repository.of('acme/widgets'),
    pullRequest: PullRequestUrl.of('https://github.com/acme/widgets/pull/66'),
    marker: MARKER,
    body: 'The stack',
  });

describe('GitHubPullRequestComments', () => {
  it('comments once where Spotlight has not yet', async () => {
    const { requests, comments } = answering([{ id: 1, body: 'LGTM' }]);

    await upsert(comments);

    expect(requests[1]).toEqual({
      url: 'https://api.github.com/repos/acme/widgets/issues/66/comments',
      method: 'POST',
      body: { body: `${MARKER}\nThe stack` },
    });
  });

  it('edits its own comment rather than adding another', async () => {
    const { requests, comments } = answering([
      { id: 1, body: 'LGTM' },
      { id: 7, body: `${MARKER}\nAn older stack`, ...APP },
    ]);

    await upsert(comments);

    expect(requests[1]).toMatchObject({
      url: 'https://api.github.com/repos/acme/widgets/issues/comments/7',
      method: 'PATCH',
    });
    expect(requests).toHaveLength(2);
  });

  it('leaves its comment as it is when it already says the same', async () => {
    const { requests, comments } = answering([
      { id: 7, body: `${MARKER}\nThe stack`, ...APP },
    ]);

    await upsert(comments);

    expect(requests).toHaveLength(1);
  });

  it('deletes its own comment', async () => {
    const { requests, comments } = answering([
      { id: 1, body: 'LGTM' },
      { id: 7, body: `${MARKER}\nAn older stack`, ...APP },
    ]);

    await comments.delete({
      workspaceId: WorkspaceId.of('ws_1'),
      repository: Repository.of('acme/widgets'),
      pullRequest: PullRequestUrl.of('https://github.com/acme/widgets/pull/66'),
      marker: MARKER,
    });

    expect(requests[1]).toMatchObject({
      url: 'https://api.github.com/repos/acme/widgets/issues/comments/7',
      method: 'DELETE',
    });
  });

  it('leaves a person’s own comment alone, even one that starts with its marker', async () => {
    const { requests, comments } = answering([
      { id: 5, body: `${MARKER}\nMy notes`, user: { type: 'User' } },
      { id: 7, body: `${MARKER}\nAn older stack`, ...APP },
    ]);

    await upsert(comments);

    expect(requests.map((each) => [each.method, each.url]).slice(1)).toEqual([
      ['PATCH', 'https://api.github.com/repos/acme/widgets/issues/comments/7'],
    ]);
  });

  it('deletes nothing where it never commented', async () => {
    const { requests, comments } = answering([{ id: 1, body: 'LGTM' }]);

    await comments.delete({
      workspaceId: WorkspaceId.of('ws_1'),
      repository: Repository.of('acme/widgets'),
      pullRequest: PullRequestUrl.of('https://github.com/acme/widgets/pull/66'),
      marker: MARKER,
    });

    expect(requests).toHaveLength(1);
  });

  describe('with several writers at once', () => {
    const writer = (github: ReturnType<typeof githubComments>) =>
      new GitHubPullRequestComments(
        {
          credential: async () => ({
            username: 'x-access-token',
            password: 'tok',
          }),
        },
        github.fetch,
      );

    it.each([2, 5])(
      'leaves one comment when %i of them comment for the first time',
      async (writers) => {
        const github = githubComments();

        await Promise.all(
          Array.from({ length: writers }, () => upsert(writer(github))),
        );

        expect(github.on('acme/widgets/pull/66')).toEqual([
          `${MARKER}\nThe stack`,
        ]);
      },
    );

    it('leaves one comment whatever order GitHub answers in', async () => {
      for (let seed = 1; seed <= 200; seed += 1) {
        let state = seed;
        const github = githubComments(async () => {
          state = (state * 48_271) % 2_147_483_647;
          for (let turn = state % 7; turn > 0; turn -= 1) {
            await Promise.resolve();
          }
        });

        await Promise.all([1, 2, 3].map(() => upsert(writer(github))));

        expect(github.on('acme/widgets/pull/66')).toEqual([
          `${MARKER}\nThe stack`,
        ]);
      }
    });
  });
});
