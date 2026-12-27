import type {
  PullRequestCommentsPort,
  StickyComment,
  StickyCommentPlace,
} from '@github/application/ports/pull-request-comments.port';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import { call } from '@github/infrastructure/github/github.rest';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { InvalidPullRequestError } from '@shared-kernel/domain/exceptions/invalid-pull-request.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { z } from 'zod';

const MAX_PAGES = 10;

// Through the GitHub client, so background work keeps the allowance kept for live work.
type GitHubCall = (
  path: string,
  token: string,
  init?: RequestInit,
) => Promise<Response>;

const numbered = (url: string): number => {
  const last = Number(url.trim().split('/').pop());

  if (!Number.isInteger(last) || last <= 0) {
    throw new InvalidPullRequestError(`at ${url} has no number`);
  }

  return last;
};

interface StickyFound {
  readonly id: number;
  readonly body: string;
}

const COMMENTS = z.array(
  z.object({
    id: z.number(),
    body: z.string().nullish(),
    user: z.object({ type: z.string() }).nullish(),
  }),
);

const commented = (response: Response): void => {
  if (!response.ok) {
    throw new UpstreamError(
      'commenting on a pull request',
      `GitHub answered ${response.status}`,
    );
  }
};

export class GitHubPullRequestComments implements PullRequestCommentsPort {
  constructor(
    private readonly access: RepositoryAccessPort,
    private readonly fetch: GitHubCall = call,
  ) {}

  async upsert(comment: StickyComment): Promise<void> {
    const { password: token } = await this.access.credential(
      comment.workspaceId,
    );
    const repo = `${comment.repository.owner}/${comment.repository.name}`;
    const number = numbered(comment.pullRequest.value);
    const existing = await this.stickyComment(
      repo,
      number,
      comment.marker,
      token,
    );
    const body = `${comment.marker}\n${comment.body}`;

    // A comment that already says this is left as it is.
    if (existing?.body === body) {
      return;
    }

    if (existing === null) {
      await this.posted(repo, number, comment.marker, body, token);
      return;
    }

    await this.edited(repo, existing.id, body, token);
  }

  async delete(place: StickyCommentPlace): Promise<void> {
    const { password: token } = await this.access.credential(place.workspaceId);
    const repo = `${place.repository.owner}/${place.repository.name}`;
    const existing = await this.stickyComment(
      repo,
      numbered(place.pullRequest.value),
      place.marker,
      token,
    );

    if (existing === null) {
      return;
    }

    await this.removed(repo, existing.id, token);
  }

  /** Another writer may comment for the first time too. Each then keeps the oldest comment, so that one is left. */
  private async posted(
    repo: string,
    number: number,
    marker: string,
    body: string,
    token: string,
  ): Promise<void> {
    const response = await this.fetch(
      `/repos/${repo}/issues/${number}/comments`,
      token,
      { method: 'POST', body: JSON.stringify({ body }) },
    );
    commented(response);

    const found = await this.stickyComments(repo, number, marker, token);
    const oldest = firstOf(found);

    for (const each of found.slice(1)) {
      await this.removed(repo, each.id, token);
    }

    if (oldest && oldest.body !== body) {
      await this.edited(repo, oldest.id, body, token);
    }
  }

  private async edited(
    repo: string,
    id: number,
    body: string,
    token: string,
  ): Promise<void> {
    commented(
      await this.fetch(`/repos/${repo}/issues/comments/${id}`, token, {
        method: 'PATCH',
        body: JSON.stringify({ body }),
      }),
    );
  }

  private async removed(
    repo: string,
    id: number,
    token: string,
  ): Promise<void> {
    const response = await this.fetch(
      `/repos/${repo}/issues/comments/${id}`,
      token,
      { method: 'DELETE' },
    );

    if (!response.ok && response.status !== 404) {
      throw new UpstreamError(
        'deleting a comment from a pull request',
        `GitHub answered ${response.status}`,
      );
    }
  }

  private async stickyComment(
    repo: string,
    number: number,
    marker: string,
    token: string,
  ): Promise<StickyFound | null> {
    for await (const found of this.pages(repo, number, marker, token)) {
      const first = firstOf(found);

      if (first) {
        return first;
      }
    }

    return null;
  }

  private async stickyComments(
    repo: string,
    number: number,
    marker: string,
    token: string,
  ): Promise<StickyFound[]> {
    const all: StickyFound[] = [];

    for await (const found of this.pages(repo, number, marker, token)) {
      all.push(...found);
    }

    return all;
  }

  /** The app's own comments with the marker on each page of comments, oldest first. */
  private async *pages(
    repo: string,
    number: number,
    marker: string,
    token: string,
  ): AsyncGenerator<StickyFound[]> {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const response = await this.fetch(
        `/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`,
        token,
      );

      if (!response.ok) {
        throw new UpstreamError(
          'reading a pull request’s comments',
          `GitHub answered ${response.status}`,
        );
      }

      const comments = COMMENTS.parse(await response.json());

      yield comments.flatMap(({ id, body, user }) =>
        user?.type === 'Bot' && body?.startsWith(marker) === true
          ? [{ id, body }]
          : [],
      );

      if (comments.length < 100) {
        return;
      }
    }
  }
}
