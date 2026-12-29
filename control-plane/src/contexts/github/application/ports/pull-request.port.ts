import type { PullRequestSnapshot } from '@github/domain/aggregates/pull-request.aggregate';
import type { PullRequestState } from '@github/domain/value-objects/pull-request-state.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface OpenedPullRequestDto {
  readonly url: string;
  readonly number: number;
  readonly id: number;
  readonly repository: string;
}

export interface PullRequestStatusDto {
  readonly state: PullRequestState;
  readonly closedAt: Date | null;
  readonly gitHubId: number | null;
  readonly mergeCommit: string | null;
  // The commit at the head of the pull request.
  readonly head: string | null;
}

export interface PullRequestMergeabilityDto {
  readonly state: PullRequestState;
  readonly mergeable: boolean | null;
  readonly branch: string | null;
  readonly base: string | null;
  // The commit at the tip of its branch.
  readonly head: string | null;
}

export interface CommitPullRequestDto {
  readonly number: number;
  readonly url: string;
  readonly title: string;
  readonly merged: boolean;
}

export interface PullRequestAt {
  readonly workspaceId: WorkspaceId;
  readonly repository: Repository;
  readonly number: number;
}

export interface PullRequestOpening {
  readonly workspaceId: WorkspaceId;
  readonly repository: Repository;
  readonly branch: string;
  readonly base: string | null;
  readonly title: string;
  readonly body: string;
}

export interface PullRequestEditing {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: PullRequestUrl;
  readonly title: string;
  readonly body: string | null;
}

export interface ChangedPathsDto {
  // Each changed file once, and a file that moved under its old path as well.
  readonly paths: readonly string[];
  // False when GitHub names only so many files and may have left some out: a path that is missing may have changed all the same.
  readonly complete: boolean;
}

export const PULL_REQUESTS = Symbol('PULL_REQUESTS');

export interface PullRequestPort {
  open(opening: PullRequestOpening): Promise<OpenedPullRequestDto>;

  edit(editing: PullRequestEditing): Promise<void>;

  statusOf(at: PullRequestAt): Promise<PullRequestStatusDto>;

  // Null when GitHub's answer does not describe a pull request.
  snapshotOf(at: PullRequestAt): Promise<PullRequestSnapshot | null>;

  // The pull request last opened from the branch, open or closed.
  newestFromBranch(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<PullRequestSnapshot | null>;

  // GitHub answers null while it still computes whether the pull request merges.
  mergeabilityOf(at: PullRequestAt): Promise<PullRequestMergeabilityDto>;

  // The time GitHub says it closed.
  close(at: PullRequestAt): Promise<Date | null>;

  // Squash-merges it at that head commit, as Spotlight's own change: GitHub refuses one whose head moved, or that its branch rules or reviews hold back.
  merge(at: PullRequestAt, head: string): Promise<void>;

  retarget(at: PullRequestAt, base: string | null): Promise<void>;

  comment(at: PullRequestAt, body: string): Promise<void>;

  changedOn(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    base: string | null,
  ): Promise<ChangedPathsDto>;

  changedIn(
    workspaceId: WorkspaceId,
    repository: Repository,
    pullRequest: PullRequestUrl,
  ): Promise<ChangedPathsDto>;

  ofCommit(
    workspaceId: WorkspaceId,
    repository: Repository,
    sha: string,
  ): Promise<readonly CommitPullRequestDto[]>;
}
