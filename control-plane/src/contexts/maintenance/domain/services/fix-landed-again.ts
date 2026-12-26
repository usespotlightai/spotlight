import {
  type Correction,
  lastRevertOf,
} from '@maintenance/domain/aggregates/correction.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { CorrectionRevert } from '@maintenance/domain/value-objects/correction-revert';
import type { NamedFixPullRequest } from '@maintenance/domain/value-objects/fix-pull-request';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

export interface FixLandedAgain {
  readonly revert: CorrectionRevert;
  readonly pullRequest: PullRequestUrl;
}

/**
 * How the fix of a pattern came about when an earlier one was reverted: the last revert that the corrections of its task record, and the pull request that landed the fix again. Null when no fix of the task was reverted.
 * Read from what the task keeps, so it is the same whether Spotlight followed the revert in time, late or never.
 */
export const fixLandedAgainOf = (
  pattern: Pattern,
  corrections: readonly Correction[],
  merged: readonly NamedFixPullRequest[],
): FixLandedAgain | null => {
  const since = pattern.fixingSince;
  const revert = pattern.fixedIn && lastRevertOf(corrections, new Map());

  if (!since || !revert) {
    return null;
  }

  const landed = merged.find(
    (each) =>
      each.mergedAt?.getTime() === since.getTime() &&
      revert.fix?.equals(each.url) !== true,
  );

  return landed ? { revert, pullRequest: landed.url } : null;
};
