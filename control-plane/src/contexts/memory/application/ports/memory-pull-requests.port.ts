import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const MEMORY_PULL_REQUESTS = Symbol('MEMORY_PULL_REQUESTS');

type MemoryFileWrite =
  | { readonly path: string; readonly content: string }
  /** Deletes the file, only while it still holds the text it was decided on. */
  | {
      readonly path: string;
      readonly content: null;
      readonly holding: string;
    };

export interface MemoryPullRequestDraft {
  readonly workspaceId: WorkspaceId;
  readonly repository: Repository;
  readonly branch: string;
  readonly title: string;
  readonly body: string;
  readonly files: readonly MemoryFileWrite[];
  /** The number of the pull request Spotlight knows is open from the branch, or null when it knows of none. */
  readonly expected: number | null;
  /**
   * The line every commit Spotlight writes on the branch ends with. A branch head that carries it is Spotlight's
   * own, recorded or not, so the next commit replaces it.
   */
  readonly mark: string;
}

export type MemoryPullRequestState = 'open' | 'merged' | 'closed';

/** A pull request on the code host, by its number and address. */
export interface HostedPullRequest {
  readonly number: number;
  readonly url: string;
}

export type DraftedPullRequest =
  /** The branch holds the files, and the pull request from it is open. */
  | ({ readonly kind: 'drafted' } & HostedPullRequest)
  /** A person pushed to the branch: Spotlight leaves it, and the pull request open from it, as they are. */
  | { readonly kind: 'held'; readonly pullRequest: HostedPullRequest | null }
  /** The default branch no longer holds the text to delete at these paths, so nothing was written. */
  | {
      readonly kind: 'changed';
      readonly paths: readonly string[];
      /** Those of the paths where it holds no file at all: removed, or moved. */
      readonly gone: readonly string[];
    }
  /** The pull request from the branch merged or closed before Spotlight wrote to it, so nothing was written. */
  | ({
      readonly kind: 'settled';
      readonly merged: boolean;
      /** The paths of the draft whose text the pull request's last commit held as the draft writes it. */
      readonly carried: readonly string[];
    } & HostedPullRequest);

export interface MemoryPullRequestsPort {
  /**
   * Writes the files on the branch, one commit off the head of the default branch that replaces Spotlight's own
   * commit there, and opens a pull request from it, or retitles the one open from the branch. Safe to repeat after
   * a drafting whose outcome was lost: it takes up what Spotlight already wrote. Never opens a second pull request
   * from a branch whose pull request merged or closed, and never deletes another text than the one decided on.
   */
  draft(draft: MemoryPullRequestDraft): Promise<DraftedPullRequest>;

  stateOf(
    workspaceId: WorkspaceId,
    repository: Repository,
    number: number,
  ): Promise<MemoryPullRequestState>;

  /** The pull request last opened from the branch, open or not: one whose record was lost is found by it. */
  newestFrom(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<
    (HostedPullRequest & { readonly state: MemoryPullRequestState }) | null
  >;

  /** Whether a person pushed to the branch: its head commit does not end with the mark Spotlight writes. */
  heldByAPerson(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    mark: string,
  ): Promise<boolean>;

  /** Closes the pull request open from the branch, if any: one a drafting opened that Spotlight never recorded. */
  closeOpenFrom(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<void>;

  comment(
    workspaceId: WorkspaceId,
    repository: Repository,
    number: number,
    body: string,
  ): Promise<void>;

  /** Closes the pull request; closing one already closed changes nothing. */
  close(
    workspaceId: WorkspaceId,
    repository: Repository,
    number: number,
  ): Promise<void>;
}
