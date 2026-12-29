import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';

// As the line's rules for them are written.
export const CLOSED_UNMERGED = Happening.of(
  'github.pull_request.closed-unmerged',
);

const MERGED = Happening.of('github.pull_request.merged');

export const closeHappening = (merged: boolean): Happening =>
  merged ? MERGED : CLOSED_UNMERGED;
