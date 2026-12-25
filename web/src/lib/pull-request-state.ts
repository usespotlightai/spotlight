import type { TaskPullRequestResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

export type TaskPullRequest = TaskPullRequestResponseDto;

export type PullRequestState = NonNullable<TaskPullRequest['state']>;

const NAMES: Record<PullRequestState, string> = {
  draft: t('changes.pullRequestState.state.draft'),
  open: t('changes.pullRequestState.state.open'),
  merged: t('changes.pullRequestState.state.merged'),
  closed: t('changes.pullRequestState.state.closed'),
};

export const pullRequestStateName = (
  state: TaskPullRequest['state'],
): string | null => (state ? NAMES[state] : null);

// The state inside a sentence.
const WORDS: Record<PullRequestState, string> = {
  draft: t('changes.pullRequestState.stateInSentence.draft'),
  open: t('changes.pullRequestState.stateInSentence.open'),
  merged: t('changes.pullRequestState.stateInSentence.merged'),
  closed: t('changes.pullRequestState.stateInSentence.closed'),
};

export const pullRequestStateWord = (state: PullRequestState): string =>
  WORDS[state];

export type PullRequestChecks = NonNullable<TaskPullRequest['checks']>;

const CHECKS: Record<PullRequestChecks['state'], string | null> = {
  passing: t('changes.pullRequestState.checks.passing'),
  pending: t('changes.pullRequestState.checks.pending'),
  failing: t('changes.pullRequestState.checks.failing'),
  cancelled: t('changes.pullRequestState.checks.cancelled'),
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
