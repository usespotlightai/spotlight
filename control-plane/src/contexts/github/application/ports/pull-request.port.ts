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
  readonly state: 'open' | 'merged' | 'closed';
  readonly closedAt: Date | null;
}

// How GitHub says a pull request ended, as its webhook would.
export interface PullRequestClosingDto {
  readonly state: 'open' | 'merged' | 'closed';
  readonly gitHubId: number | null;
  readonly mergeCommit: string | null;
  readonly closedAt: Date | null;
}

export interface PullRequestMergeabilityDto {
  readonly state: 'open' | 'merged' | 'closed';
  readonly mergeable: boolean | null;
  readonly branch: string | null;
  readonly base: string | null;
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

export const PULL_REQUESTS = Symbol('PULL_REQUESTS');

export interface PullRequestPort {
  open(opening: PullRequestOpening): Promise<OpenedPullRequestDto>;

  edit(editing: PullRequestEditing): Promise<void>;

  statusOf(at: PullRequestAt): Promise<PullRequestStatusDto>;

  closingOf(at: PullRequestAt): Promise<PullRequestClosingDto>;

  // GitHub answers null while it still computes whether the pull request merges.
  mergeabilityOf(at: PullRequestAt): Promise<PullRequestMergeabilityDto>;

  close(at: PullRequestAt): Promise<void>;

  retarget(at: PullRequestAt, base: string | null): Promise<void>;

  comment(at: PullRequestAt, body: string): Promise<void>;

  changedOn(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    base: string | null,
  ): Promise<readonly string[]>;

  changedIn(
    workspaceId: WorkspaceId,
    repository: Repository,
    pullRequest: PullRequestUrl,
  ): Promise<readonly string[]>;

  ofCommit(
    workspaceId: WorkspaceId,
    repository: Repository,
    sha: string,
  ): Promise<readonly CommitPullRequestDto[]>;
}
