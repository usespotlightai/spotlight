import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import {
  isAfter,
  type KnownClose,
  type PullRequestClose,
} from '@work/domain/value-objects/pull-request-close';

type Close = Omit<PullRequestClose, 'url'>;

export class OwnedPullRequest {
  private constructor(
    readonly url: PullRequestUrl,
    readonly openedAt: Date,
    readonly closedAt: Date | null,
    readonly closeRouted: boolean,
    readonly merged: boolean,
    // When it last closed, merged or reopened, in the order the GitHub context gives them.
    readonly stateAt: Date | null,
    // Whether the close that was routed is a merge. Null: none was routed, or it was before the kind was kept.
    readonly routedMerged: boolean | null,
    readonly routedAt: Date | null,
  ) {}

  static of(
    url: PullRequestUrl,
    openedAt: Date,
    closedAt: Date | null = null,
    closeRouted = false,
    merged = false,
    stateAt: Date | null = closedAt,
    routedMerged: boolean | null = null,
    routedAt: Date | null = null,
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
      routedMerged,
      routedAt,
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
      merged: false,
      stateAt: stateAt ?? this.stateAt,
      // A reopen from before the close that was routed says nothing about that one.
      ...(isAfter(this.routedAt, stateAt)
        ? {}
        : { closeRouted: false, routedMerged: null, routedAt: null }),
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

  routedClose(close: Close): OwnedPullRequest {
    return this.hasRouted(close)
      ? this
      : this.with({
          closeRouted: true,
          routedMerged: close.merged,
          routedAt: close.at,
        });
  }

  // Only a pull request that reopened closes again: a merge after a close without one is still to route, and so is a later close.
  hasRouted(close: Close): boolean {
    return (
      this.closeRouted &&
      (this.mergeRouted || !(close.merged || isAfter(close.at, this.routedAt)))
    );
  }

  // A merge can be told by a happening before it is recorded.
  get knownMerged(): boolean {
    return this.merged || this.routedMerged === true;
  }

  // Its last close, as far as it is known: recorded, or told by a happening, or both.
  get lastClose(): KnownClose | null {
    const recorded = {
      url: this.url,
      merged: this.merged,
      at: this.closedAt,
    };

    if (!this.open && !this.hasRouted(recorded)) {
      return { ...recorded, told: false };
    }

    return this.closeRouted
      ? {
          url: this.url,
          merged: this.mergeRouted,
          at: this.routedAt ?? this.closedAt,
          told: true,
        }
      : null;
  }

  // A close routed before the kind was kept is taken for the one that is recorded.
  private get mergeRouted(): boolean {
    return this.routedMerged ?? (this.merged || this.open);
  }

  // Whether it is known to have reopened, or closed again, since a close that only now is told.
  leftBehind(close: Close): boolean {
    return !close.merged && isAfter(this.closedAt ?? this.stateAt, close.at);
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
    readonly routedMerged?: boolean | null;
    readonly routedAt?: Date | null;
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
      change.routedMerged === undefined
        ? this.routedMerged
        : change.routedMerged,
      change.routedAt === undefined ? this.routedAt : change.routedAt,
    );
  }
}
