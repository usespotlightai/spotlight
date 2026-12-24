import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

/** One close of a pull request. */
export interface PullRequestClose {
  readonly url: PullRequestUrl;
  readonly merged: boolean;
  // Null: nobody said when.
  readonly at: Date | null;
}

/** Told: its happening came. Else it is only recorded so far. */
export interface KnownClose extends PullRequestClose {
  readonly told: boolean;
}

/** Of two times that are not both known, neither is after the other. */
export const isAfter = (one: Date | null, other: Date | null): boolean =>
  one !== null && other !== null && one.getTime() > other.getTime();

/** Of two at the same time, the close without a merge counts as the later: a person is asked once too often rather than never. */
export const closesAfter = (
  one: Omit<PullRequestClose, 'url'>,
  other: Omit<PullRequestClose, 'url'>,
): boolean =>
  isAfter(one.at, other.at) ||
  (one.at !== null &&
    one.at.getTime() === other.at?.getTime() &&
    !one.merged &&
    other.merged);
