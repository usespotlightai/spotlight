import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

// What a revert of the task's change says: the pull request that reverted it, and why when the revert says.
interface SaidRevert {
  readonly by: PullRequestUrl;
  readonly reason: string | null;
}

// A revert as a correction records it, with the pull request it undid: null for one recorded before Spotlight kept that.
export interface CorrectionRevert extends SaidRevert {
  readonly fix: PullRequestUrl | null;
}

// A revert with when it was made: when the pull request that reverted the change merged. Null when that is not known: nothing else says it, as the last update of the reverted pull request lies before the revert.
export interface TimedRevert extends CorrectionRevert {
  readonly madeAt: Date | null;
}

/** Whether a revert was made after another one. One made at no known time counts as the last, so that the pattern stays with the team. */
export const revertedAfter = (
  revert: Pick<TimedRevert, 'madeAt'>,
  other: Pick<TimedRevert, 'madeAt'>,
): boolean =>
  other.madeAt !== null &&
  (revert.madeAt === null || revert.madeAt.getTime() > other.madeAt.getTime());

const KEY = 'revert:';

const SAYS = 'The change was reverted by ';

const BECAUSE = '. The reason: ';

export const revertKeyOf = (by: PullRequestUrl): string => `${KEY}${by.value}`;

// What the correction says, so the grouper and people can judge the revert by the person's reason.
export const revertTextOf = (revert: SaidRevert): string =>
  revert.reason === null
    ? `${SAYS}${revert.by.value}`
    : `${SAYS}${revert.by.value}${BECAUSE}${revert.reason}`;

// The revert that a correction keyed and worded by revertKeyOf and revertTextOf says, or null when it says none.
export const revertOf = (said: {
  readonly key: string;
  readonly text: string | null;
  readonly reverted: PullRequestUrl | null;
}): CorrectionRevert | null => {
  if (!said.key.startsWith(KEY)) {
    return null;
  }

  let by: PullRequestUrl;

  try {
    by = PullRequestUrl.of(said.key.slice(KEY.length));
  } catch {
    return null;
  }

  const told = `${SAYS}${by.value}${BECAUSE}`;
  const reason = said.text?.startsWith(told)
    ? said.text.slice(told.length).trim()
    : null;

  return { by, reason: nonEmpty(reason) ? reason : null, fix: said.reverted };
};
