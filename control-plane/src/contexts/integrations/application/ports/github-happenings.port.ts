import type { Happened } from '@work/application/contracts/happenings.contract';

export const GITHUB_HAPPENINGS = Symbol('GITHUB_HAPPENINGS');

export interface ConflictedPullRequest {
  readonly pullRequest: string;
  readonly branch: string | null;
  readonly base: string;
}

// A pull request that GitHub merged or closed, whose webhook never came.
export interface ReconciledClose {
  readonly pullRequest: string;
  readonly merged: boolean;
  readonly closedAt: Date | null;
}

export interface GitHubHappeningsPort {
  conflicted(conflict: ConflictedPullRequest): readonly Happened[];

  reconciledClose(close: ReconciledClose): readonly Happened[];
}
