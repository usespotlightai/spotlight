import type { PullRequestStage } from '@github/domain/aggregates/pull-request.aggregate';
import type { PullRequestState } from '@github/domain/value-objects/pull-request-state.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

export const pullRequestStageOf = (stored: {
  readonly state: PullRequestState;
  readonly closedAt: Date | null;
}): PullRequestStage => {
  const { state, closedAt } = stored;

  if (state !== 'open') {
    return { kind: state, closedAt };
  }
  if (closedAt !== null) {
    throw new InconsistentStateError(
      'pull request',
      'is open but has a time it was closed',
    );
  }

  return { kind: state };
};
