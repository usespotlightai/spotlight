import type { CheckedChange } from '@replays/domain/value-objects/checked-change.vo';
import type { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import type { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';

// The newest push of its pull request, one from before it, or one whose place Spotlight cannot tell.
export type PushStanding = 'newest' | 'older' | 'unknown';

// How the code host has a pull request now.
export interface PullRequestHead {
  readonly commit: string;
  // The commit that merges it into its base for a try, which CI on GitHub runs at and may name.
  readonly merged: string | null;
}

interface KnownCheck {
  readonly id: ReplayCheckId;
  readonly version: number;
}

interface CheckOfPullRequest extends KnownCheck {
  checks(change: CheckedChange): boolean;
}

const isNamed = (commit: string, by: string): boolean => commit.startsWith(by);

/**
 * The push that a request asks for a check of. Only the newest push of a pull
 * request is checked anew once its own check was replaced. An older one starts
 * no check. One whose place is unknown is answered or checked as if nobody had
 * asked for its place. The place was read after the checks it knows: a check
 * of another change that started since, or that was saved since as it answered
 * again, may be of a later push.
 */
export class AskedPush {
  private constructor(
    readonly ref: PlannedRef,
    readonly standing: PushStanding,
    private readonly known: ReadonlyMap<string, number>,
  ) {}

  static of(
    ref: PlannedRef,
    standing: PushStanding,
    known: readonly KnownCheck[],
  ): AskedPush {
    return new AskedPush(
      ref,
      standing,
      new Map(known.map((each) => [each.id.value, each.version])),
    );
  }

  // Of no pull request, so no other push takes its place.
  static alone(ref: PlannedRef): AskedPush {
    return new AskedPush(ref, 'newest', new Map());
  }

  static isHead(commit: string, head: PullRequestHead): boolean {
    return isNamed(head.commit, commit);
  }

  /**
   * The place of a commit that is not the head itself. The code host may still
   * name the try merge of an earlier head, so one counts as the newest push
   * only if it holds the head. Any other commit that holds the head is an
   * earlier try merge of it, or a push the code host does not show yet or was
   * forced back from: which of them cannot be told.
   */
  static besideHead(
    commit: string,
    head: PullRequestHead,
    lastShared: string | null,
  ): PushStanding {
    const isTryMerge = head.merged !== null && isNamed(head.merged, commit);

    if (lastShared === head.commit) {
      return isTryMerge ? 'newest' : 'unknown';
    }

    return lastShared === null || isTryMerge ? 'unknown' : 'older';
  }

  // A commit that the base or the default branch holds was not pushed for the pull request: CI on GitHub names the last one of the default branch in some of its events.
  static besideBase(isOnBase: boolean): PushStanding {
    return isOnBase ? 'unknown' : 'older';
  }

  get isNewest(): boolean {
    return this.standing === 'newest';
  }

  get isOlder(): boolean {
    return this.standing === 'older';
  }

  get isUnknown(): boolean {
    return this.standing === 'unknown';
  }

  // Whether a check of another change of its pull request started since, so it may be the newest push no more.
  isFollowedBy(
    ofPullRequest: readonly CheckOfPullRequest[],
    change: CheckedChange,
  ): boolean {
    return (
      this.isNewest &&
      ofPullRequest.some(
        (each) => !each.checks(change) && !this.known.has(each.id.value),
      )
    );
  }

  // The same, or one of them was saved since.
  isOutdatedBy(
    ofPullRequest: readonly CheckOfPullRequest[],
    change: CheckedChange,
  ): boolean {
    return (
      this.isNewest &&
      ofPullRequest.some(
        (each) =>
          !each.checks(change) &&
          this.known.get(each.id.value) !== each.version,
      )
    );
  }
}
