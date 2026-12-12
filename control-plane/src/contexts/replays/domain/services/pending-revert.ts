import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';

// The revert a refused search at a station points to: the open one, or one a person closed while the pick it undoes is still live (R11-P3-45).
export const pendingRevertOf = (
  reverts: readonly ConfigPullRequest[],
  picks: readonly ConfigPullRequest[],
): ConfigPullRequest | null => {
  const open = reverts.find((each) => each.isOpen);

  if (open) {
    return open;
  }

  return (
    reverts.find(
      (each) =>
        each.current === 'closed' &&
        picks.some(
          (pick) =>
            each.reverts !== null &&
            pick.id.equals(each.reverts) &&
            pick.revertable,
        ),
    ) ?? null
  );
};
