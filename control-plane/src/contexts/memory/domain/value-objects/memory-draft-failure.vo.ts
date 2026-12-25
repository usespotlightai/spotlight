import { startOf } from '@shared-kernel/domain/cut';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

const LONGEST_REASON = 500;

/** A repository the last drafting could not write to, why, and when. */
export interface MemoryDraftFailure {
  readonly repository: Repository;
  readonly reason: string;
  readonly at: Date;
}

export const memoryDraftFailureOf = (input: {
  repository: Repository;
  reason: string;
  at: Date;
}): MemoryDraftFailure => {
  const reason = input.reason.trim() || 'The code host gave no reason';

  return {
    ...input,
    reason:
      reason.length > LONGEST_REASON
        ? `${startOf(reason, LONGEST_REASON - 1).trimEnd()}…`
        : reason,
  };
};
