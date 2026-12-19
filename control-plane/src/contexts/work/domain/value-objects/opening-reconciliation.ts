import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

/** How far GitHub's clock may be from Spotlight's. */
export const GITHUB_CLOCK_SKEW_MS = 2 * 60_000;

/** The opening whose outcome Spotlight did not learn: what it asked GitHub for, and when Spotlight claimed it. */
export interface UnknownOpening {
  readonly repository: Repository;
  readonly title: string;
  readonly startedAt: Date;
}

/** The newest pull request GitHub has from the task's branch. */
export interface BranchPullRequest {
  readonly url: PullRequestUrl;
  readonly open: boolean;
  readonly openedAt: Date;
  readonly base: string | null;
  readonly title: string;
  readonly authorIsBot: boolean;
}

export type OpeningReconciliation<T> =
  | {
      readonly kind: 'opened';
      readonly task: T;
      readonly pullRequest: PullRequestUrl;
    }
  | { readonly kind: 'not-opened' }
  | { readonly kind: 'unknown' }
  // The newest pull request from the branch is needed to tell.
  | { readonly kind: 'look-up' };
