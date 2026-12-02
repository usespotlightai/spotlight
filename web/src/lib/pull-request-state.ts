import type { TaskPullRequestResponseDto } from '@/lib/api';

export type TaskPullRequest = TaskPullRequestResponseDto;

export type PullRequestState = NonNullable<TaskPullRequest['state']>;

const NAMES: Record<PullRequestState, string> = {
  draft: 'Draft',
  open: 'Open',
  merged: 'Merged',
  closed: 'Closed',
};

export const pullRequestStateName = (
  state: TaskPullRequest['state'],
): string | null => (state ? NAMES[state] : null);

export type PullRequestChecks = NonNullable<TaskPullRequest['checks']>;

const CHECKS: Record<PullRequestChecks['state'], string | null> = {
  passing: 'Checks passing',
  pending: 'Checks pending',
  failing: 'Checks failing',
  cancelled: 'Checks cancelled',
  none: null,
};

/** What the checks on the head of the pull request say, or null while there is nothing to say. */
export const checksNameOf = (
  checks: TaskPullRequest['checks'],
): string | null => (checks ? CHECKS[checks.state] : null);

export const checksFail = (pullRequest: TaskPullRequest): boolean =>
  pullRequest.checks?.state === 'failing';

export const pullRequestStateAt = (
  pullRequests: readonly TaskPullRequest[],
  url: string,
): PullRequestState | null =>
  pullRequests.find((each) => each.url === url)?.state ?? null;
