import type { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';

// What a person may read of why a config pull request was not opened: a github-error carries the raw error, which stays in the logs.
export const shownReasonOf = (
  reason: Pick<ConfigPullRequestReason, 'code' | 'message'> | null,
): string | null =>
  reason === null || reason.code === 'github-error' ? null : reason.message;
