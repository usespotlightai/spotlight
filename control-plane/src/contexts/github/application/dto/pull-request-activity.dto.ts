import type { TestedCommit } from '@github/application/ports/check-runs.port';
import type { HeadChecksState } from '@github/domain/services/head-checks';
import type { FailedSuiteConclusion } from '@github/domain/services/pull-request-activity-policy';

type PullRequestActivityKind =
  | 'opened'
  | 'labelled'
  | 'merged'
  | 'closed-unmerged'
  | 'commented'
  | 'changes-requested'
  | 'checks-failed';

export interface PullRequestReviewComment {
  readonly body: string;
  readonly path: string | null;
  readonly from: number | null;
  readonly to: number | null;
  readonly id: string | null;
}

/** Who wrote a comment or a review. */
export interface PullRequestSpeaker {
  readonly login: string | null;
  readonly outside: boolean;
  readonly repositoryIsPrivate: boolean;
}

export interface PullRequestDetails {
  readonly title: string;
  readonly body: string | null;
  readonly author: string | null;
  readonly authorAssociation: string | null;
  readonly draft: boolean;
  readonly merged: boolean;
}

export interface CheckSuite {
  readonly id: number;
  readonly repository: string;
  // The branch the pull request merges into.
  readonly base: string | null;
  // The commit it ran on.
  readonly head: string | null;
  // How it failed; null for one that did not. A suite that never started may list no check at all.
  readonly conclusion: FailedSuiteConclusion | null;
  // When it completed; a suite that runs again completes again.
  readonly completedAt: Date | null;
}

export interface FailedCheck {
  readonly name: string;
  readonly step: string | null;
  readonly summary: string | null;
  readonly log: string | null;
  readonly tests: readonly string[];
  readonly failures: readonly string[];
  readonly tested: TestedCommit | null;
  /** Whether GitHub failed the check before any step ran, or the check failed on the code it ran. */
  readonly cause: 'infrastructure' | 'code';
}

/** The checks on the latest commit of the base branch when a pull request's checks failed. */
export interface BaseChecks {
  readonly branch: string;
  readonly commit: string;
  readonly state: HeadChecksState;
  readonly failed: readonly string[];
}

export interface PullRequestActivity {
  readonly activity: PullRequestActivityKind;
  readonly branch: string | null;
  readonly pullRequest: string | null;
  readonly label: string | null;
  readonly labelledWithOpening: boolean;
  readonly details: PullRequestDetails | null;
  readonly reviewComment: PullRequestReviewComment | null;
  readonly speaker: PullRequestSpeaker | null;
  readonly ignoredAsBot: boolean;
  readonly sentByBot: boolean;
  readonly checkSuite: CheckSuite | null;
  readonly failedChecks: readonly FailedCheck[];
  readonly baseChecks: BaseChecks | null;
  // When a merge or a close happened, as GitHub says; null for other activity.
  readonly closedAt: Date | null;
}
