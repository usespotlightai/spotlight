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

// Checks that GitHub failed before any step ran, and would not run again.
export interface RefusedRerun {
  readonly pullRequest: string;
  readonly branch: string | null;
  readonly checks: readonly string[];
}

export interface GitHubHappeningsPort {
  conflicted(conflict: ConflictedPullRequest): readonly Happened[];

  rerunRefused(refused: RefusedRerun): readonly Happened[];

  reconciledClose(close: ReconciledClose): readonly Happened[];
}
