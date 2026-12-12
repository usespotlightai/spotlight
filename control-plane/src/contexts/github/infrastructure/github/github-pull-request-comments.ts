import type {
  PullRequestCommentsPort,
  StickyComment,
  StickyCommentPlace,
} from '@github/application/ports/pull-request-comments.port';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import { call } from '@github/infrastructure/github/github.rest';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { InvalidPullRequestError } from '@shared-kernel/domain/exceptions/invalid-pull-request.error';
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
  z.object({ id: z.number(), body: z.string().nullish() }),
);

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

    const response =
      existing !== null && existing.id !== 0
        ? await this.fetch(
            `/repos/${repo}/issues/comments/${existing.id}`,
            token,
            { method: 'PATCH', body: JSON.stringify({ body }) },
          )
        : await this.fetch(`/repos/${repo}/issues/${number}/comments`, token, {
            method: 'POST',
            body: JSON.stringify({ body }),
          });

    if (!response.ok) {
      throw new UpstreamError(
        'commenting on a pull request',
        `GitHub answered ${response.status}`,
      );
    }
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

    if (existing === null || existing.id === 0) {
      return;
    }

    const response = await this.fetch(
      `/repos/${repo}/issues/comments/${existing.id}`,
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
      const found = comments.find(
        (each) => each.body?.startsWith(marker) === true,
      );

      if (found) {
        return { id: found.id, body: found.body ?? '' };
      }
      if (comments.length < 100) {
        return null;
      }
    }

    return null;
  }
}
