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

export const pullRequestStateAt = (
  pullRequests: readonly TaskPullRequest[],
  url: string,
): PullRequestState | null =>
  pullRequests.find((each) => each.url === url)?.state ?? null;
