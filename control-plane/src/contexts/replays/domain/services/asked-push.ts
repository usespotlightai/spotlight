import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import type { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';

// The newest push of its pull request, one from before it, as when an old CI job runs again, or one whose place Spotlight cannot tell.
export type PushStanding = 'newest' | 'older' | 'unknown';

// How the code host has a pull request now.
export interface PullRequestHead {
  readonly commit: string;
  // The commit that merges it into its base for a try, which CI on GitHub runs at and may name.
  readonly merged: string | null;
}

const isNamed = (commit: string, by: string): boolean => commit.startsWith(by);

/**
 * The push that a request asks for a check of. Only the newest push of a pull
 * request stops the checks of its other changes. Its place was read after the
 * checks it knows: a check that started since, or that was saved since as it
 * answered again, may be of a later push.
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
    known: readonly ReplayCheck[],
  ): AskedPush {
    return new AskedPush(
      ref,
      standing,
      new Map(known.map((each) => [each.id.value, each.version])),
    );
  }

  // Nothing of its pull request was checked yet, so there is no other push to compare it with.
  static first(ref: PlannedRef): AskedPush {
    return new AskedPush(ref, 'newest', new Map());
  }

  static isAtHead(commit: string, head: PullRequestHead): boolean {
    return (
      isNamed(head.commit, commit) ||
      (head.merged !== null && isNamed(head.merged, commit))
    );
  }

  // A commit that holds the head is a merge of it from before its base moved, or a push the branch was forced back from: which of the two cannot be told.
  static besideHead(
    head: PullRequestHead,
    lastShared: string | null,
  ): PushStanding {
    return lastShared === null || lastShared === head.commit
      ? 'unknown'
      : 'older';
  }

  get isNewest(): boolean {
    return this.standing === 'newest';
  }

  get isOlder(): boolean {
    return this.standing === 'older';
  }

  // Whether a check of its pull request started since, so it may be the newest push no more.
  isFollowedBy(ofPullRequest: readonly ReplayCheck[]): boolean {
    return (
      this.isNewest &&
      ofPullRequest.some((each) => !this.known.has(each.id.value))
    );
  }

  // The same, or one of them was saved since.
  isOutdatedBy(ofPullRequest: readonly ReplayCheck[]): boolean {
    return (
      this.isNewest &&
      ofPullRequest.some(
        (each) => this.known.get(each.id.value) !== each.version,
      )
    );
  }

  /**
   * What a new check of it is a check of. A check of a pull request stops
   * those before it, so the check of an older push is of its commit only. One
   * whose place is unknown stops the others as long as it is asked for the
   * first time; asked for again, it may be an old CI job, and stands beside
   * them.
   */
  checkedAs(asked: {
    readonly again: boolean;
    readonly stopsOthers: boolean;
  }): PlannedRef {
    return this.isOlder ||
      (this.standing === 'unknown' && asked.again && asked.stopsOthers)
      ? this.ref.withoutPullRequest()
      : this.ref;
  }

  // Whether a check that answers it stands beside the newest push's, which the person who asked is told.
  standsBeside(answer: ReplayCheck): boolean {
    return (
      this.isOlder ||
      (this.standing === 'unknown' && answer.ref.pullRequest === null)
    );
  }
}
