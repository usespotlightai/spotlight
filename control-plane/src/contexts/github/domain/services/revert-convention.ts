import { startOf } from '@shared-kernel/domain/cut';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

export type RevertTarget =
  | { readonly kind: 'number'; readonly number: number }
  | { readonly kind: 'title'; readonly title: string };

const REVERTS_IN_BODY =
  /^[ \t]*Reverts[ \t]+(?:([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+))?#(\d+)(?=[.:]?(?:[ \t]|$))/im;

const REVERT_TITLE = /^Revert\s+"(.+)"\s*$/;

const REVERTS_LINES =
  /^[ \t]*Reverts[ \t]+(?:[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)?#\d+(?=[.:]?(?:[ \t]|$))[.:]?[ \t]*/gim;

// A squash merge ends its commit title with " (#N)", and a merge commit says "Merge pull request #N from …"; git revert quotes either.
const NUMBERED_COMMIT_TITLE = [
  /\s\(#(\d+)\)$/,
  /^Merge pull request #(\d+) from \S+$/,
];

export const resolvedRevertTarget = (target: RevertTarget): RevertTarget => {
  if (target.kind === 'number') {
    return target;
  }

  const number = NUMBERED_COMMIT_TITLE.map(
    (pattern) => pattern.exec(target.title.trim())?.[1],
  ).find(nonEmpty);

  return nonEmpty(number) ? { kind: 'number', number: Number(number) } : target;
};

export const revertTargetOf = (pullRequest: {
  readonly title: string;
  readonly body: string | null;
  readonly repository: Repository;
}): RevertTarget | null => {
  const named = nonEmpty(pullRequest.body)
    ? REVERTS_IN_BODY.exec(pullRequest.body)
    : null;

  const owner = named?.[1];
  const number = named?.[2];
  const title = REVERT_TITLE.exec(pullRequest.title.trim())?.[1];

  if (
    nonEmpty(number) &&
    (nonEmpty(owner)
      ? owner.toLowerCase() === pullRequest.repository.value.toLowerCase()
      : nonEmpty(title))
  ) {
    return { kind: 'number', number: Number(number) };
  }

  return nonEmpty(title)
    ? resolvedRevertTarget({ kind: 'title', title })
    : null;
};

// The most of a revert's description kept as its reason. It is shown in a notice and quoted to the grouper, so a long description is cut.
const MAX_REVERT_REASON = 1_000;

// Why a revert reverts, as the person wrote it in its description: the description without its "Reverts #N" or "Reverts owner/repo#N", cut to MAX_REVERT_REASON. Null when that line is all it says, or when the pull request reverts nothing.
export const revertReasonOf = (pullRequest: {
  readonly title: string;
  readonly body: string | null;
  readonly repository: Repository;
}): string | null => {
  if (revertTargetOf(pullRequest) === null) {
    return null;
  }

  const reason = pullRequest.body?.replace(REVERTS_LINES, '').trim();

  if (!nonEmpty(reason)) {
    return null;
  }

  return reason.length > MAX_REVERT_REASON
    ? `${startOf(reason, MAX_REVERT_REASON - 2).trimEnd()} …`
    : reason;
};

export const sameRevertTarget = (
  one: RevertTarget | null,
  other: RevertTarget | null,
): boolean => {
  if (one === null || other === null) {
    return one === other;
  }

  return one.kind === 'number' && other.kind === 'number'
    ? one.number === other.number
    : one.kind === 'title' &&
        other.kind === 'title' &&
        one.title === other.title;
};

export interface MergeCandidate {
  readonly merged: boolean;
  readonly closedAt: Date | null;
}

export const lastMergedOf = <Candidate extends MergeCandidate>(
  titled: readonly Candidate[],
): Candidate | null =>
  [...titled]
    .filter((each) => each.merged)
    .sort(
      (a, b) => (b.closedAt?.getTime() ?? 0) - (a.closedAt?.getTime() ?? 0),
    )[0] ?? null;
