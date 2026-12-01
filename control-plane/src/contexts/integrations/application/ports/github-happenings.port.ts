import type { Happened } from '@work/application/contracts/happenings.contract';

export const GITHUB_HAPPENINGS = Symbol('GITHUB_HAPPENINGS');

export interface ConflictedPullRequest {
  readonly pullRequest: string;
  readonly branch: string | null;
  readonly base: string;
}

// A pull request that GitHub merged or closed, whose webhook never came.
export interface UnreportedClose {
  readonly pullRequest: string;
  readonly merged: boolean;
}

export interface GitHubHappeningsPort {
  conflicted(conflict: ConflictedPullRequest): readonly Happened[];

  closedUnreported(close: UnreportedClose): readonly Happened[];
}
