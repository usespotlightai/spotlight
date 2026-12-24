import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

export class OwnedPullRequest {
  private constructor(
    readonly url: PullRequestUrl,
    readonly openedAt: Date,
    readonly closedAt: Date | null,
    readonly closeRouted: boolean,
    readonly merged: boolean,
    // When it last closed, merged or reopened, in the order the GitHub context gives them.
    readonly stateAt: Date | null,
  ) {}

  static of(
    url: PullRequestUrl,
    openedAt: Date,
    closedAt: Date | null = null,
    closeRouted = false,
    merged = false,
    stateAt: Date | null = closedAt,
  ): OwnedPullRequest {
    if (merged && !closedAt) {
      throw new InconsistentStateError(
        'owned pull request',
        'merged, yet never closed',
      );
    }

    return new OwnedPullRequest(
      url,
      openedAt,
      closedAt,
      closeRouted,
      merged,
      stateAt,
    );
  }

  get open(): boolean {
    return this.closedAt === null;
  }

  get settled(): boolean {
    return this.closedAt !== null || this.closeRouted;
  }

  // A task can hear of closes, merges and reopens late or twice. Only one later than the last it knows of says something new. A merge is always the last.
  reopened(stateAt: Date | null): OwnedPullRequest {
    if (
      this.merged ||
      !this.isNews(stateAt) ||
      (stateAt === null && !this.settled)
    ) {
      return this;
    }

    return this.with({
      closedAt: null,
      closeRouted: false,
      merged: false,
      stateAt: stateAt ?? this.stateAt,
    });
  }

  closed(at: Date, merged: boolean, stateAt: Date = at): OwnedPullRequest {
    if (this.merged || (!merged && !this.isNews(stateAt))) {
      return this;
    }

    return this.with({
      closedAt: at,
      merged,
      stateAt: this.isNews(stateAt) ? stateAt : this.stateAt,
    });
  }

  routedClose(): OwnedPullRequest {
    return this.closeRouted ? this : this.with({ closeRouted: true });
  }

  private isNews(stateAt: Date | null): boolean {
    return (
      stateAt === null ||
      this.stateAt === null ||
      stateAt.getTime() > this.stateAt.getTime()
    );
  }

  private with(change: {
    readonly closedAt?: Date | null;
    readonly closeRouted?: boolean;
    readonly merged?: boolean;
    readonly stateAt?: Date | null;
  }): OwnedPullRequest {
    return new OwnedPullRequest(
      this.url,
      this.openedAt,
      change.closedAt === undefined ? this.closedAt : change.closedAt,
      change.closeRouted ?? this.closeRouted,
      change.merged ?? this.merged,
      change.stateAt === undefined ? this.stateAt : change.stateAt,
    );
  }
}
