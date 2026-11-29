import { NoGitHubInstallationError } from '@github/application/errors/no-github-installation.error';
import { RepositoryUnreachableError } from '@github/application/errors/repository-unreachable.error';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { CommitConfigPullRequestsPort } from '@insights/application/ports/commit-config-pull-requests.port';
import type { FoundPullRequest } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const unanswerable = (error: unknown): boolean =>
  error instanceof NoGitHubInstallationError ||
  error instanceof RepositoryUnreachableError ||
  (error instanceof UpstreamError && !error.retryable);

export class GitHubCommitConfigPullRequests implements CommitConfigPullRequestsPort {
  constructor(private readonly pullRequests: PullRequestPort) {}

  async of(
    workspaceId: WorkspaceId,
    commit: SourceCommit,
  ): Promise<readonly FoundPullRequest[]> {
    try {
      const found = await this.pullRequests.ofCommit(
        workspaceId,
        commit.repository,
        commit.sha,
      );

      return found.map((each) => ({
        url: PullRequestUrl.of(each.url),
        merged: each.merged,
      }));
    } catch (error) {
      if (unanswerable(error)) {
        return [];
      }
      throw error;
    }
  }
}
