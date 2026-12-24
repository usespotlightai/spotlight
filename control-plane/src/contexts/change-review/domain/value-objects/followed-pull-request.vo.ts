import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

// What the decisions of a task heard of one of its pull requests. It can hear of a close or reopening late, twice, or before the one it followed.
export class FollowedPullRequest {
  private constructor(
    readonly url: PullRequestUrl,
    readonly closedAt: Date | null,
    readonly merged: boolean,
    // When it last closed or reopened, in the order the GitHub context gives them.
    readonly stateAt: Date | null,
  ) {}

  static of(url: PullRequestUrl): FollowedPullRequest {
    return new FollowedPullRequest(url, null, false, null);
  }

  static rehydrate(input: {
    readonly url: PullRequestUrl;
    readonly closedAt: Date | null;
    readonly merged: boolean;
    readonly stateAt: Date | null;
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
      input.merged,
      input.stateAt,
    );
  }

  get open(): boolean {
    return this.closedAt === null && !this.merged;
  }

  // `stateAt` is the place of the close in the order the GitHub context gives a pull request's closes and reopenings.
  closed(at: Date, stateAt: Date = at): FollowedPullRequest {
    return this.merged || !this.isNews(stateAt)
      ? this
      : new FollowedPullRequest(this.url, at, false, stateAt);
  }

  reopened(stateAt: Date | null): FollowedPullRequest {
    return this.merged ||
      !this.isNews(stateAt) ||
      (stateAt === null && this.open)
      ? this
      : new FollowedPullRequest(this.url, null, false, stateAt ?? this.stateAt);
  }

  // Nothing follows a merge. One after a close means that it was reopened in between.
  mergedAt(at: Date): FollowedPullRequest {
    return this.merged
      ? this
      : new FollowedPullRequest(this.url, at, true, this.stateAt);
  }

  private isNews(stateAt: Date | null): boolean {
    return (
      stateAt === null ||
      this.stateAt === null ||
      stateAt.getTime() > this.stateAt.getTime()
    );
  }
}
