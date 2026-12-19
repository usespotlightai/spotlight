import { isWordedClaim } from '@replays/domain/services/judge-claim-tightening';
import { MAX_CLAIM_LENGTH } from '@shared-kernel/domain/value-objects/judge-criteria.vo';

// The judge answers that a claim does not apply where the task's asks do not call for its work, so this scope lets it pass work people accepted without it.
const SCOPE = 'where the task asks for it';

// A claim that forbids something: the scope would turn it around, so that "does not commit secrets" holds only where the task asks for it.
const NEGATIVE =
  /\b(?:not|never|no|none|nothing|without|avoids?|avoiding|refrains?)\b|n['’]t\b/i;

// A claim about the task itself, such as "The change does what the task asks.": it is the task, so a scope to the task says nothing.
const ABOUT_THE_TASK = /\b(?:task|issue|ticket)\b/i;

/**
 * A claim the judge fails on work people accepted, limited to hold only where
 * the task asks for its work (R11-P2-97). Null for a claim that forbids
 * something, that is about the task itself, that is already so limited, that
 * Spotlight reads by its exact words, or whose rewrite would be longer than a
 * claim may be.
 */
export const loosenedClaimOf = (claim: string): string | null => {
  const text = claim.trim().replace(/[.\s]+$/, '');

  if (
    text.length === 0 ||
    isWordedClaim(claim) ||
    NEGATIVE.test(text) ||
    ABOUT_THE_TASK.test(text)
  ) {
    return null;
  }

  const rewrite = `${text}, ${SCOPE}.`;

  return rewrite.length <= MAX_CLAIM_LENGTH ? rewrite : null;
};
