import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

export const PULL_REQUEST_CHECKS_STATES = [
  'passing',
  'pending',
  'failing',
  'cancelled',
  'none',
] as const;

export type PullRequestChecksState =
  (typeof PULL_REQUEST_CHECKS_STATES)[number];

/** Where the checks on the head commit of one pull request stand, and the names of the checks that failed. */
export class PullRequestChecks {
  private constructor(
    readonly pullRequest: PullRequestUrl,
    readonly state: PullRequestChecksState,
    readonly failed: readonly string[],
  ) {}

  static of(input: {
    pullRequest: PullRequestUrl;
    state: PullRequestChecksState;
    failed?: readonly string[];
  }): PullRequestChecks {
    return new PullRequestChecks(input.pullRequest, input.state, [
      ...(input.failed ?? []),
    ]);
  }

  get failing(): boolean {
    return this.state === 'failing';
  }
}
