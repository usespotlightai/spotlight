import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

export class OwnedPullRequest {
  private constructor(
    readonly url: PullRequestUrl,
    readonly openedAt: Date,
    readonly closedAt: Date | null,
    readonly closeRouted: boolean,
    readonly merged: boolean,
    readonly reopenedAt: Date | null,
  ) {}

  static of(
    url: PullRequestUrl,
    openedAt: Date,
    closedAt: Date | null = null,
    closeRouted = false,
    merged = false,
    reopenedAt: Date | null = null,
  ): OwnedPullRequest {
    return new OwnedPullRequest(
      url,
      openedAt,
      closedAt,
      closeRouted,
      merged,
      reopenedAt,
    );
  }

  get open(): boolean {
    return this.closedAt === null;
  }

  get settled(): boolean {
    return this.closedAt !== null || this.closeRouted;
  }

  // A task can hear of a reopen late, twice or before the close it followed. One of a merged pull request, or older than its last close or reopen, is over. One in the second of the close came after it, as only a closed pull request reopens.
  reopened(at: Date | null): OwnedPullRequest {
    if (this.merged || (at !== null && this.knowsLaterThan(at))) {
      return this;
    }

    return at === null && !this.settled
      ? this
      : this.with({
          closedAt: null,
          closeRouted: false,
          reopenedAt: at ?? this.reopenedAt,
        });
  }

  // A merge after a close means it was reopened in between, though the task did not hear of it. A close that is not a merge is over once the pull request reopened or closed again since.
  closed(at: Date, merged: boolean): OwnedPullRequest {
    if (this.merged || (!merged && this.leftBehind(at))) {
      return this;
    }

    return this.with({ closedAt: at, merged });
  }

  routedClose(): OwnedPullRequest {
    return this.closeRouted ? this : this.with({ closeRouted: true });
  }

  private knowsLaterThan(reopened: Date): boolean {
    return (
      (this.closedAt !== null &&
        this.closedAt.getTime() > reopened.getTime()) ||
      (this.reopenedAt !== null &&
        this.reopenedAt.getTime() >= reopened.getTime())
    );
  }

  private leftBehind(close: Date): boolean {
    return [this.closedAt, this.reopenedAt].some(
      (each) => each !== null && each.getTime() >= close.getTime(),
    );
  }

  private with(change: {
    readonly closedAt?: Date | null;
    readonly closeRouted?: boolean;
    readonly merged?: boolean;
    readonly reopenedAt?: Date | null;
  }): OwnedPullRequest {
    return new OwnedPullRequest(
      this.url,
      this.openedAt,
      change.closedAt === undefined ? this.closedAt : change.closedAt,
      change.closeRouted ?? this.closeRouted,
      change.merged ?? this.merged,
      change.reopenedAt === undefined ? this.reopenedAt : change.reopenedAt,
    );
  }
}
