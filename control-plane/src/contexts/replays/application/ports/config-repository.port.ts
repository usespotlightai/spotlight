import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ConfigFile {
  readonly path: string;
  readonly content: string;
  readonly commit: string;
}

export interface ConfigFileChange {
  readonly path: string;
  readonly content: string;
}

export interface ConfigFileContent {
  readonly path: string;
  readonly content: string;
}

export interface ConfigPath {
  readonly path: string;
  readonly isLink: boolean;
}

export interface ConfigCommit {
  readonly branch: string;
  readonly base: string;
  readonly replacing: string | null;
  // The line by which a later try knows this commit as Spotlight's own, also when another was kept after it.
  readonly mark: string;
  readonly message: string;
  readonly files: readonly ConfigFileChange[];
}

export interface ConfigPullRequestOpening {
  readonly branch: string;
  readonly title: string;
  readonly body: string;
}

export interface OpenedConfigPullRequest {
  readonly url: string;
  readonly number: number;
  readonly hostId: number;
  readonly repository: string;
}

export interface EarlierConfigPullRequest extends OpenedConfigPullRequest {
  readonly state: ConfigPullRequestStatus['state'];
  readonly closedAt: Date | null;
}

export interface ConfigPullRequestAt {
  readonly repository: Repository;
  readonly number: number;
}

export interface ConfigPullRequestStatus {
  readonly state: 'open' | 'closed' | 'merged';
  readonly closedAt: Date | null;
  // The commit at the head of the pull request, or null when the code host does not say.
  readonly head: string | null;
}

export const CONFIG_REPOSITORY = Symbol('CONFIG_REPOSITORY');

export interface ConfigRepositoryPort {
  fileAt(
    workspaceId: WorkspaceId,
    repository: Repository,
    path: string,
    commit?: string,
  ): Promise<ConfigFile | null>;

  /** With a limit, a folder holding more files throws ConfigFolderTooLargeError before any is read. */
  filesUnder(
    workspaceId: WorkspaceId,
    repository: Repository,
    directory: string,
    commit: string,
    limit?: number,
  ): Promise<readonly ConfigFileContent[]>;

  /** Every path at a commit, or null when the code host does not list them all. */
  pathsAt(
    workspaceId: WorkspaceId,
    repository: Repository,
    commit: string,
  ): Promise<readonly ConfigPath[] | null>;

  /** The commit at the head of the branch when Spotlight wrote it, known by its mark, or as the one it kept: commits from before there were marks have none. Null when somebody else did, or there is no such branch. */
  ownHead(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    own: { readonly mark: string; readonly kept: string | null },
  ): Promise<string | null>;

  // The branch moves to the new commit only after keep took it; when keep throws, the branch stays as it was.
  committed(
    workspaceId: WorkspaceId,
    repository: Repository,
    commit: ConfigCommit,
    keep: (commit: string) => Promise<void>,
  ): Promise<void>;

  opened(
    workspaceId: WorkspaceId,
    repository: Repository,
    opening: ConfigPullRequestOpening,
  ): Promise<OpenedConfigPullRequest>;

  // The newest pull request from the branch, also when somebody closed or merged it.
  newestFrom(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<EarlierConfigPullRequest | null>;

  statusOf(
    workspaceId: WorkspaceId,
    pullRequest: ConfigPullRequestAt,
  ): Promise<ConfigPullRequestStatus>;

  // The time the code host says it closed.
  closed(
    workspaceId: WorkspaceId,
    pullRequest: ConfigPullRequestAt,
  ): Promise<Date | null>;

  merged(
    workspaceId: WorkspaceId,
    pullRequest: ConfigPullRequestAt,
    head: string,
  ): Promise<void>;

  commented(
    workspaceId: WorkspaceId,
    pullRequest: ConfigPullRequestAt,
    body: string,
  ): Promise<void>;
}
