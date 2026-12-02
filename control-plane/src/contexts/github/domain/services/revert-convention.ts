import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

export type RevertTarget =
  | { readonly kind: 'number'; readonly number: number }
  | { readonly kind: 'title'; readonly title: string };

const REVERTS_IN_BODY =
  /^\s*Reverts\s+([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)#(\d+)\s*$/im;

const REVERT_TITLE = /^Revert\s+"(.+)"\s*$/;

const REVERTS_LINES =
  /^\s*Reverts\s+[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+#\d+\s*$/gim;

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

  if (
    nonEmpty(owner) &&
    nonEmpty(number) &&
    owner.toLowerCase() === pullRequest.repository.value.toLowerCase()
  ) {
    return { kind: 'number', number: Number(number) };
  }

  const title = REVERT_TITLE.exec(pullRequest.title.trim())?.[1];

  return nonEmpty(title) ? { kind: 'title', title } : null;
};

// The most of a revert's description kept as its reason. It is shown in a notice and quoted to the grouper, so a long description is cut.
const MAX_REVERT_REASON = 1_000;

// Why a revert reverts, as the person wrote it in its description: the description without GitHub's "Reverts owner/repo#N" line, cut to MAX_REVERT_REASON. Null when that line is all it says, or when the pull request reverts nothing.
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
    ? `${reason.slice(0, MAX_REVERT_REASON - 2).trimEnd()} …`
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
