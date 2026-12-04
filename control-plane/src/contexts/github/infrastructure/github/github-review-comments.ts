import { GitHubUnansweredError } from '@github/application/errors/github-unanswered.error';
import {
  REPOSITORY_ACCESS,
  type RepositoryAccessPort,
} from '@github/application/ports/repository-access.port';
import type {
  ReviewCommentReplied,
  ReviewCommentReply,
  ReviewCommentsPort,
} from '@github/application/ports/review-comments.port';
import { Inject, Injectable } from '@nestjs/common';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { InvalidPullRequestError } from '@shared-kernel/domain/exceptions/invalid-pull-request.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { z } from 'zod';

const API = 'https://api.github.com';

const MAX_THREAD_PAGES = 20;

const THREADS = `
query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id
          isResolved
          comments(first: 100) { nodes { id body } }
        }
      }
    }
  }
}`;

const REPLY = `
mutation($thread: ID!, $body: String!) {
  addPullRequestReviewThreadReply(
    input: { pullRequestReviewThreadId: $thread, body: $body }
  ) { clientMutationId }
}`;

const RESOLVE = `
mutation($thread: ID!) {
  resolveReviewThread(input: { threadId: $thread }) { clientMutationId }
}`;

const THREAD = z.object({
  id: z.string(),
  isResolved: z.boolean(),
  comments: z.object({
    nodes: z.array(z.object({ id: z.string(), body: z.string() })),
  }),
});

type Thread = z.infer<typeof THREAD>;

const THREADS_ANSWER = z
  .object({
    repository: z
      .object({
        pullRequest: z
          .object({
            reviewThreads: z
              .object({
                pageInfo: z
                  .object({
                    hasNextPage: z.boolean(),
                    endCursor: z.string().nullish(),
                  })
                  .optional(),
                nodes: z.array(THREAD).optional(),
              })
              .optional(),
          })
          .nullish(),
      })
      .nullish(),
  })
  .nullish();

const GRAPHQL_ANSWER = z.object({
  data: z.unknown().optional(),
  errors: z.array(z.object({ message: z.string().optional() })).optional(),
});

const numbered = (url: string): number => {
  const last = Number(url.trim().split('/').pop());

  if (!Number.isInteger(last) || last <= 0) {
    throw new InvalidPullRequestError(`at ${url} has no number`);
  }

  return last;
};

@Injectable()
export class GitHubReviewComments implements ReviewCommentsPort {
  constructor(
    @Inject(REPOSITORY_ACCESS)
    private readonly access: RepositoryAccessPort,
  ) {}

  async reply(reply: ReviewCommentReply): Promise<ReviewCommentReplied> {
    const { password: token } = await this.access.credential(reply.workspaceId);
    const thread = await this.threadContaining(reply, token);

    if (!thread) {
      await this.comment(reply, token);

      return 'on-pull-request';
    }

    const already = thread.comments.nodes.some(
      (each) => each.body.trim() === reply.body.trim(),
    );

    if (!already) {
      await this.graphql(REPLY, { thread: thread.id, body: reply.body }, token);
    }

    if (reply.resolve && !thread.isResolved) {
      await this.graphql(RESOLVE, { thread: thread.id }, token);
    }

    return 'in-thread';
  }

  // Reads every page of threads: one not found would be answered on the pull request instead.
  private async threadContaining(
    reply: ReviewCommentReply,
    token: string,
  ): Promise<Thread | null> {
    let after: string | null = null;

    for (let page = 0; page < MAX_THREAD_PAGES; page += 1) {
      const read = await this.graphql(
        THREADS,
        {
          owner: reply.repository.owner,
          name: reply.repository.name,
          number: numbered(reply.pullRequest.value),
          after,
        },
        token,
      );

      const threads =
        THREADS_ANSWER.parse(read)?.repository?.pullRequest?.reviewThreads;
      const found = threads?.nodes?.find((each) =>
        each.comments.nodes.some((one) => one.id === reply.reviewComment),
      );

      if (found) {
        return found;
      }

      const next = threads?.pageInfo?.hasNextPage
        ? threads.pageInfo.endCursor
        : null;

      if (!nonEmpty(next)) {
        return null;
      }

      after = next;
    }

    throw new UpstreamError(
      'replying to a review comment',
      `the pull request has more than ${MAX_THREAD_PAGES * 100} review threads, and the comment is not in them`,
    );
  }

  private async comment(
    reply: ReviewCommentReply,
    token: string,
  ): Promise<void> {
    const at = numbered(reply.pullRequest.value);
    const path = `/repos/${reply.repository.owner}/${reply.repository.name}/issues/${at}/comments`;
    const response = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: this.headers(token),
      body: JSON.stringify({ body: reply.body }),
    }).catch((error: unknown) => {
      throw new GitHubUnansweredError(`POST ${path}`, error);
    });

    if (!response.ok) {
      throw new UpstreamError(
        'replying to a review comment',
        `GitHub answered ${response.status}`,
        response.status,
      );
    }
  }

  private async graphql(
    query: string,
    variables: Record<string, unknown>,
    token: string,
  ): Promise<unknown> {
    const response = await fetch(`${API}/graphql`, {
      method: 'POST',
      headers: this.headers(token),
      body: JSON.stringify({ query, variables }),
    }).catch((error: unknown) => {
      throw new GitHubUnansweredError('POST /graphql', error);
    });

    const answered = GRAPHQL_ANSWER.parse(await response.json());

    if (
      !response.ok ||
      (answered.errors !== undefined && answered.errors.length !== 0)
    ) {
      throw new UpstreamError(
        'replying to a review comment',
        answered.errors?.[0]?.message ?? `GitHub answered ${response.status}`,
        response.status,
      );
    }

    return answered.data;
  }

  private headers(token: string): Record<string, string> {
    return {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    };
  }
}
