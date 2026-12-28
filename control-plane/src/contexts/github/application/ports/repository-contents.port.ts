import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface RepositoryFileDto {
  readonly content: string;
  readonly blobSha: string;
  readonly commit: string;
  readonly defaultBranch: string;
}

export interface RepositoryFileContent {
  readonly path: string;
  readonly content: string;
}

/** The line a commit message ends with, by which its writer knows the commit again. */
export interface CommitMark {
  readonly line: string;
  /**
   * The line also names the parent and the tree of the commit. A commit that repeats it on another parent or with
   * other files, as after a rebase, an amend of its files or a commit on top, is then not the writer's own. An amend
   * of only the message above it, the author or the signature keeps it.
   */
  readonly sealed: boolean;
}

export interface BranchHead {
  readonly commit: string;
  readonly isMarked: boolean;
}

export interface RepositoryCommit {
  readonly branch: string;
  readonly base: string;
  readonly replacing: string | null;
  readonly message: string;
  readonly files: readonly RepositoryFileContent[];
  /** Paths the commit deletes. */
  readonly deleting: readonly string[];
  /** A branch head with the same mark may be replaced as well as `replacing`; null to replace only `replacing`. */
  readonly mark: CommitMark | null;
}

/** A file right inside a folder: its text, or null when it is not a regular file (a symlink or a submodule). */
export interface RepositoryFolderFile {
  readonly name: string;
  readonly content: string | null;
}

export interface RepositoryHead {
  readonly commit: string;
  readonly defaultBranch: string;
}

export interface RepositoryPath {
  readonly path: string;
  readonly isLink: boolean;
}

export const REPOSITORY_CONTENTS = Symbol('REPOSITORY_CONTENTS');

export interface RepositoryContentsPort {
  fileAt(
    workspaceId: WorkspaceId,
    repository: Repository,
    path: string,
    ref?: string,
  ): Promise<RepositoryFileDto | null>;

  headOf(
    workspaceId: WorkspaceId,
    repository: Repository,
  ): Promise<RepositoryHead>;

  /** The latest commit of a branch; null when there is no such branch. */
  tipOf(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<string | null>;

  /** The files right inside a folder at a commit, leaving out the folders in it; empty when it has no such folder. */
  filesIn(
    workspaceId: WorkspaceId,
    repository: Repository,
    directory: string,
    ref: string,
  ): Promise<readonly RepositoryFolderFile[]>;

  /** The regular files under a folder at a commit, with their text; with a limit, a folder holding more files throws RepositoryFolderTooLargeError before any is read. */
  filesUnder(
    workspaceId: WorkspaceId,
    repository: Repository,
    directory: string,
    ref: string,
    limit?: number,
  ): Promise<readonly RepositoryFileContent[]>;

  /** Every path at a commit; null when it is not there, or has more than GitHub lists at once. After filesUnder of the same commit, this asks GitHub nothing more. */
  pathsAt(
    workspaceId: WorkspaceId,
    repository: Repository,
    ref: string,
  ): Promise<readonly RepositoryPath[] | null>;

  /** The head commit of the branch and whether it has the mark; null when there is no such branch. */
  headOfBranch(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    mark: CommitMark,
  ): Promise<BranchHead | null>;

  /** The branch moves to the new commit only after keep took it; when keep throws, the branch stays as it was. */
  committed(
    workspaceId: WorkspaceId,
    repository: Repository,
    commit: RepositoryCommit,
    keep?: (commit: string) => Promise<void>,
  ): Promise<string>;
}
