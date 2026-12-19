import { isWordedClaim } from '@replays/domain/services/judge-claim-tightening';
import { MAX_CLAIM_LENGTH } from '@shared-kernel/domain/value-objects/judge-criteria.vo';

// The judge answers that a claim does not apply where the task's asks do not call for its work, so this scope lets it pass work people accepted without it.
const SCOPE = 'where the task asks for it';

/**
 * A claim the judge fails on work people accepted, reworded to hold only where
 * the task asks for its work (R11-P2-97). Null for a claim that is already so
 * scoped, that Spotlight reads by its exact words, or whose rewrite would be
 * longer than a claim may be.
 */
export const loosenedClaimOf = (claim: string): string | null => {
  const text = claim.trim().replace(/[.\s]+$/, '');

  if (text.length === 0 || isWordedClaim(claim) || text.includes(SCOPE)) {
    return null;
  }

  const rewrite = `${text}, ${SCOPE}.`;

  return rewrite.length <= MAX_CLAIM_LENGTH ? rewrite : null;
};
