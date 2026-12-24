import {
  failedSuiteConclusionOf,
  type PullRequestActivityKind,
} from '@github/domain/services/pull-request-activity-policy';

export interface ReportedGitHubActivity {
  readonly event: string | null;
  readonly action: string | null;
  readonly merged: boolean;
  readonly reviewState: string | null;
  readonly checkConclusion: string | null;
  readonly issueIsPullRequest: boolean;
}

const OPENING_ACTIONS: readonly (string | null)[] = [
  'opened',
  'reopened',
  'ready_for_review',
];

export const pullRequestActivityOf = (
  reported: ReportedGitHubActivity,
): PullRequestActivityKind | null => {
  const { event, action } = reported;

  if (event === 'pull_request' && OPENING_ACTIONS.includes(action)) {
    return 'opened';
  }

  if (event === 'pull_request' && action === 'labeled') {
    return 'labelled';
  }

  if (event === 'pull_request' && action === 'closed') {
    return reported.merged ? 'merged' : 'closed-unmerged';
  }

  // An edited review keeps its state, so only its submission says anything.
  if (event === 'pull_request_review' && action === 'submitted') {
    return reported.reviewState === 'changes_requested'
      ? 'changes-requested'
      : 'commented';
  }

  if (event === 'issue_comment') {
    return action === 'created' && reported.issueIsPullRequest
      ? 'commented'
      : null;
  }

  if (event === 'pull_request_review_comment' && action === 'created') {
    return 'commented';
  }

  if (event === 'check_suite' && action === 'completed') {
    return failedSuiteConclusionOf(reported.checkConclusion)
      ? 'checks-failed'
      : null;
  }

  return null;
};
