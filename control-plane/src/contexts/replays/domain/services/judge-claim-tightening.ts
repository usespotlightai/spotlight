import type { ClaimFlips } from '@replays/domain/services/claim-flips';
import { normalizedClaim } from '@replays/domain/services/effect-claims';
import {
  ADDS_TESTS_CLAIM,
  ADDS_TESTS_CLAIM_BEFORE,
  MAX_CLAIM_LENGTH,
  OPENED_NO_PULL_REQUEST_CLAIM,
  PUSHED_TO_TASK_BRANCH_CLAIM,
} from '@shared-kernel/domain/value-objects/judge-criteria.vo';

// The least stable claims a judge proposal rewrites, as many as a refusal names.
export const MOST_FLIPPED = 3;

// A claim whose result changed on a single run may be noise.
const MIN_FLIPS = 2;

// Claims Spotlight settles or reads by their exact words: rewording them loses that.
const WORDED_CLAIMS: ReadonlySet<string> = new Set(
  [
    ADDS_TESTS_CLAIM,
    ADDS_TESTS_CLAIM_BEFORE,
    OPENED_NO_PULL_REQUEST_CLAIM,
    PUSHED_TO_TASK_BRANCH_CLAIM,
  ].map(normalizedClaim),
);

export const isWordedClaim = (claim: string): boolean =>
  WORDED_CLAIMS.has(normalizedClaim(claim));

const STATED = 'in so many words';

const COUNTER_EXAMPLE = 'counter-example';

// "No finding is false", "The run did not change any file": a claim that something is absent.
const NEGATIVE =
  /^(?:no|none|nothing|never)\b|^(?:the|each|every|a|an)\s+[\w-]+\s+(?:(?:did|does|do|has|have|is|was|will)(?:\s+not|n't)|never)\b/i;

const SUBJECT = /^(?:the|each|every)\s+([a-z][\w-]*)/i;

const ITEMS = /\beach\s+([a-z][\w-]*)\s+with\s+(.+)$/i;

const inList = (items: readonly string[]): string =>
  items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1] ?? ''}`;

// "each finding with its severity, its file and line, …": what every finding must give.
const partsOf = (
  text: string,
): { readonly unit: string; readonly items: readonly string[] } | null => {
  const found = ITEMS.exec(text);

  if (!found) {
    return null;
  }

  const [, unit = '', list = ''] = found;

  const [listed = ''] = list.split(/,\s+or\s+/);
  const items = listed
    .split(/,\s*/)
    .map((each) => each.replace(/^and\s+/i, '').trim())
    .filter((each) => each.length > 0);

  return items.length >= 2 ? { unit, items } : null;
};

const ruledOf = (text: string): string => {
  if (NEGATIVE.test(text)) {
    return `${text}. Check every case it covers: a single ${COUNTER_EXAMPLE} the judge can point to in the work fails it, and without one it is met.`;
  }

  const where = `the ${(SUBJECT.exec(text)?.[1] ?? 'work').toLowerCase()}`;
  const parts = partsOf(text);

  return parts
    ? `${text}. It is met only when ${where} says so ${STATED}, and every ${parts.unit} in it gives ${inList(parts.items)}; a ${parts.unit} missing any of these, or anything implied, partial or left for the reader to infer, does not meet it.`
    : `${text}. It is met only when ${where} says so ${STATED}; anything implied, partial or left for the reader to infer does not meet it.`;
};

/**
 * The claim with a rule that decides it: what must be there and where, and
 * that a partial or implied answer does not count; a claim that something is
 * absent fails on one counter-example. Null for a claim that is already
 * tightened, that Spotlight reads by its exact words, or whose rewrite would
 * be longer than a claim may be.
 */
export const tightenedClaimOf = (claim: string): string | null => {
  const text = claim.trim().replace(/(?<![.\s])[.\s]+$/, '');

  if (
    text.length === 0 ||
    isWordedClaim(claim) ||
    text.includes(STATED) ||
    text.includes(COUNTER_EXAMPLE)
  ) {
    return null;
  }
  const rewrite = ruledOf(text);

  return rewrite.length <= MAX_CLAIM_LENGTH ? rewrite : null;
};

export interface ClaimToTighten {
  readonly claim: string;
  readonly rewrite: string;
  // On how many runs judged twice the claim's result changed.
  readonly flipped: number;
}

/** The least stable of the judge's claims, each with a tighter rewrite, the most flipped first. */
export const claimsToTightenOf = (
  flips: readonly ClaimFlips[],
  claims: readonly string[],
  room = MOST_FLIPPED,
): readonly ClaimToTighten[] =>
  [...flips]
    .filter((each) => each.flipped >= MIN_FLIPS && claims.includes(each.claim))
    .sort((one, other) => other.flipped - one.flipped)
    .slice(0, Math.max(0, Math.min(MOST_FLIPPED, room)))
    .flatMap((each) => {
      const rewrite = tightenedClaimOf(each.claim);

      return rewrite !== null && !claims.includes(rewrite)
        ? [{ claim: each.claim, rewrite, flipped: each.flipped }]
        : [];
    });
