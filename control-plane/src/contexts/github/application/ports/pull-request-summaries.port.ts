import type { HeadChecksState } from '@github/domain/services/head-checks';
import type { PullRequestStatus } from '@github/domain/value-objects/pull-request-state.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** What GitHub last reported of the checks on the head commit, from the check suites that completed on it. */
export interface HeadChecksSummaryDto {
  readonly state: HeadChecksState;
  readonly failed: readonly string[];
}

export interface PullRequestSummaryDto {
  readonly url: string;
  readonly state: PullRequestStatus;
  readonly title: string;
  readonly author: string | null;
  readonly authorIsBot: boolean;
  readonly additions: number | null;
  readonly deletions: number | null;
  readonly changedFiles: number | null;
  readonly updatedAt: Date;
  readonly checks: HeadChecksSummaryDto | null;
  // Whether it merges into its base, as GitHub last said; null while unknown.
  readonly mergeable: boolean | null;
  // The last head GitHub read as merging cleanly into its base.
  readonly cleanHead: string | null;
  // The head last pushed to it, when known.
  readonly head: string | null;
}

export interface PullRequestSummariesPort {
  of(
    workspaceId: WorkspaceId,
    urls: readonly PullRequestUrl[],
  ): Promise<readonly PullRequestSummaryDto[]>;
}

export const PULL_REQUEST_SUMMARIES = Symbol('PULL_REQUEST_SUMMARIES');
