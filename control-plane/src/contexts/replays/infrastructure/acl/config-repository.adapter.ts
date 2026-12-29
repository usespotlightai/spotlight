import { BranchTakenError } from '@github/application/errors/branch-taken.error';
import { NoGitHubInstallationError } from '@github/application/errors/no-github-installation.error';
import { RepositoryFileUnwritableError } from '@github/application/errors/repository-file-unwritable.error';
import { RepositoryFolderTooLargeError } from '@github/application/errors/repository-folder-too-large.error';
import { RepositoryUnreachableError } from '@github/application/errors/repository-unreachable.error';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type {
  CommitMark,
  RepositoryContentsPort,
} from '@github/application/ports/repository-contents.port';
import { ConfigFolderTooLargeError } from '@replays/application/errors/config-folder-too-large.error';
import { ConfigRepositoryError } from '@replays/application/errors/config-repository.error';
import type {
  ConfigCommit,
  ConfigFile,
  ConfigFileContent,
  ConfigPath,
  ConfigPullRequestAt,
  ConfigPullRequestOpening,
  ConfigPullRequestStatus,
  ConfigRepositoryPort,
  OpenedConfigPullRequest,
  EarlierConfigPullRequest,
} from '@replays/application/ports/config-repository.port';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const withRepositoryErrors = async <T>(call: () => Promise<T>): Promise<T> => {
  try {
    return await call();
  } catch (error) {
    if (
      error instanceof RepositoryUnreachableError ||
      error instanceof NoGitHubInstallationError
    ) {
      throw new ConfigRepositoryError('repository-unreachable', error.message);
    }
    if (error instanceof BranchTakenError) {
      throw new ConfigRepositoryError('branch-taken', error.message);
    }
    if (error instanceof RepositoryFolderTooLargeError) {
      throw new ConfigFolderTooLargeError(error.message);
    }
    if (error instanceof RepositoryFileUnwritableError) {
      throw new ConfigRepositoryError('file-unwritable', error.message);
    }
    if (error instanceof UpstreamError && !error.retryable) {
      throw new ConfigRepositoryError('github-error', error.message);
    }
    throw error;
  }
};

const sealedBy = (line: string): CommitMark => ({ line, sealed: true });

export class ConfigRepository implements ConfigRepositoryPort {
  constructor(
    private readonly contents: RepositoryContentsPort,
    private readonly pullRequests: PullRequestPort,
  ) {}

  async fileAt(
    workspaceId: WorkspaceId,
    repository: Repository,
    path: string,
    commit?: string,
  ): Promise<ConfigFile | null> {
    const found = await withRepositoryErrors(() =>
      this.contents.fileAt(workspaceId, repository, path, commit),
    );

    return found
      ? { path, content: found.content, commit: found.commit }
      : null;
  }

  async filesUnder(
    workspaceId: WorkspaceId,
    repository: Repository,
    directory: string,
    commit: string,
    limit?: number,
  ): Promise<readonly ConfigFileContent[]> {
    return withRepositoryErrors(() =>
      this.contents.filesUnder(
        workspaceId,
        repository,
        directory,
        commit,
        limit,
      ),
    );
  }

  async pathsAt(
    workspaceId: WorkspaceId,
    repository: Repository,
    commit: string,
  ): Promise<readonly ConfigPath[] | null> {
    return withRepositoryErrors(() =>
      this.contents.pathsAt(workspaceId, repository, commit),
    );
  }

  async ownHead(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    { mark, kept }: { readonly mark: string; readonly kept: string | null },
  ): Promise<string | null> {
    const head = await withRepositoryErrors(() =>
      this.contents.headOfBranch(
        workspaceId,
        repository,
        branch,
        sealedBy(mark),
      ),
    );

    return head && (head.isMarked || head.commit === kept) ? head.commit : null;
  }

  async committed(
    workspaceId: WorkspaceId,
    repository: Repository,
    commit: ConfigCommit,
    keep: (commit: string) => Promise<void>,
  ): Promise<void> {
    await withRepositoryErrors(() =>
      this.contents.committed(
        workspaceId,
        repository,
        {
          branch: commit.branch,
          base: commit.base,
          replacing: commit.replacing,
          message: commit.message,
          files: commit.files.map((each) => ({
            path: each.path,
            content: each.content,
          })),
          deleting: [],
          mark: sealedBy(commit.mark),
        },
        keep,
      ),
    );
  }

  async opened(
    workspaceId: WorkspaceId,
    repository: Repository,
    opening: ConfigPullRequestOpening,
  ): Promise<OpenedConfigPullRequest> {
    const opened = await withRepositoryErrors(() =>
      this.pullRequests.open({
        workspaceId,
        repository,
        branch: opening.branch,
        base: null,
        title: opening.title,
        body: opening.body,
      }),
    );

    return {
      url: opened.url,
      number: opened.number,
      hostId: opened.id,
      repository: opened.repository,
    };
  }

  async newestFrom(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<EarlierConfigPullRequest | null> {
    const newest = await withRepositoryErrors(() =>
      this.pullRequests.newestFromBranch(workspaceId, repository, branch),
    );

    if (newest === null) {
      return null;
    }
    // Read as none, Spotlight would open a second one.
    if (newest.gitHubId === null) {
      throw new UpstreamError(
        'GitHub',
        `named the pull request ${newest.url.value} without its id`,
      );
    }

    return {
      url: newest.url.value,
      number: newest.number,
      hostId: newest.gitHubId,
      repository: newest.repository.value,
      state: newest.state,
      closedAt: newest.closedAt,
    };
  }

  async statusOf(
    workspaceId: WorkspaceId,
    pullRequest: ConfigPullRequestAt,
  ): Promise<ConfigPullRequestStatus> {
    const status = await withRepositoryErrors(() =>
      this.pullRequests.statusOf({ workspaceId, ...pullRequest }),
    );

    return {
      state: status.state,
      closedAt: status.closedAt,
      head: status.head,
    };
  }

  async closed(
    workspaceId: WorkspaceId,
    pullRequest: ConfigPullRequestAt,
  ): Promise<Date | null> {
    return withRepositoryErrors(() =>
      this.pullRequests.close({ workspaceId, ...pullRequest }),
    );
  }

  async merged(
    workspaceId: WorkspaceId,
    pullRequest: ConfigPullRequestAt,
    head: string,
  ): Promise<void> {
    await withRepositoryErrors(() =>
      this.pullRequests.merge({ workspaceId, ...pullRequest }, head),
    );
  }

  async commented(
    workspaceId: WorkspaceId,
    pullRequest: ConfigPullRequestAt,
    body: string,
  ): Promise<void> {
    await withRepositoryErrors(() =>
      this.pullRequests.comment({ workspaceId, ...pullRequest }, body),
    );
  }
}
