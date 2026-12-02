import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

// A revert of the task's change, as a correction says it: the pull request that reverted it, and why when the revert says.
export interface CorrectionRevert {
  readonly by: PullRequestUrl;
  readonly reason: string | null;
}

const KEY = 'revert:';

const SAYS = 'The change was reverted by ';

const BECAUSE = '. The reason: ';

export const revertKeyOf = (by: PullRequestUrl): string => `${KEY}${by.value}`;

// What the correction says, so the grouper and people can judge the revert by the person's reason.
export const revertTextOf = (revert: CorrectionRevert): string =>
  revert.reason === null
    ? `${SAYS}${revert.by.value}`
    : `${SAYS}${revert.by.value}${BECAUSE}${revert.reason}`;

// The revert that a correction keyed and worded by revertKeyOf and revertTextOf says, or null when it says none.
export const revertOf = (said: {
  readonly key: string;
  readonly text: string | null;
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

  return { by, reason: nonEmpty(reason) ? reason : null };
};
