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
}

export interface FailedCheck {
  readonly name: string;
  readonly step: string | null;
  readonly summary: string | null;
  readonly log: string | null;
}

export interface PullRequestActivity {
  readonly activity: PullRequestActivityKind;
  readonly branch: string | null;
  readonly pullRequest: string | null;
  readonly label: string | null;
  // The label came with the opening of the pull request, which GitHub may report again as a labelling.
  readonly labelledWithOpening: boolean;
  readonly details: PullRequestDetails | null;
  readonly reviewComment: PullRequestReviewComment | null;
  readonly ignoredAsBot: boolean;
  readonly sentByBot: boolean;
  readonly checkSuite: CheckSuite | null;
  readonly failedChecks: readonly FailedCheck[];
  // When a merge or a close happened, as GitHub says; null for other activity.
  readonly closedAt: Date | null;
}
