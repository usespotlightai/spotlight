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
  /** When it merged, as GitHub says; null while it did not, or when GitHub did not say. */
  readonly mergedAt: Date | null;
  readonly checks: HeadChecksSummaryDto | null;
}

export interface PullRequestSummariesPort {
  of(
    workspaceId: WorkspaceId,
    urls: readonly PullRequestUrl[],
  ): Promise<readonly PullRequestSummaryDto[]>;
}

export const PULL_REQUEST_SUMMARIES = Symbol('PULL_REQUEST_SUMMARIES');
