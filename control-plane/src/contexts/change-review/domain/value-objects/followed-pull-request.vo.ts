import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

const latest = (...dates: readonly (Date | null)[]): number =>
  Math.max(...dates.map((each) => each?.getTime() ?? -Infinity));

// What the decisions of a task heard of one of its pull requests. It can hear of a close or reopening late, twice, or before the one it followed.
export class FollowedPullRequest {
  private constructor(
    readonly url: PullRequestUrl,
    readonly closedAt: Date | null,
    readonly reopenedAt: Date | null,
    readonly merged: boolean,
  ) {}

  static of(url: PullRequestUrl): FollowedPullRequest {
    return new FollowedPullRequest(url, null, null, false);
  }

  static rehydrate(input: {
    readonly url: PullRequestUrl;
    readonly closedAt: Date | null;
    readonly reopenedAt: Date | null;
    readonly merged: boolean;
  }): FollowedPullRequest {
    if (input.merged && input.closedAt === null) {
      throw new InconsistentStateError(
        'followed pull request',
        'is merged without the time it merged',
      );
    }

    return new FollowedPullRequest(
      input.url,
      input.closedAt,
      input.reopenedAt,
      input.merged,
    );
  }

  get open(): boolean {
    return this.closedAt === null && !this.merged;
  }

  closed(at: Date): FollowedPullRequest {
    return this.merged || latest(this.closedAt, this.reopenedAt) >= at.getTime()
      ? this
      : new FollowedPullRequest(this.url, at, this.reopenedAt, false);
  }

  // Only a closed pull request reopens, so one in the second of its close came after it.
  reopened(at: Date | null): FollowedPullRequest {
    const over =
      at === null
        ? this.open
        : latest(this.closedAt) > at.getTime() ||
          latest(this.reopenedAt) >= at.getTime();

    return this.merged || over
      ? this
      : new FollowedPullRequest(this.url, null, at ?? this.reopenedAt, false);
  }

  // Nothing follows a merge. One after a close means that it was reopened in between.
  mergedAt(at: Date): FollowedPullRequest {
    return this.merged
      ? this
      : new FollowedPullRequest(this.url, at, this.reopenedAt, true);
  }
}
