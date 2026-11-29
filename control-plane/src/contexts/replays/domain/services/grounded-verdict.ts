import type {
  CitedReason,
  JudgeEvidence,
} from '@replays/domain/services/judge-evidence';
import type { JudgeReason } from '@replays/domain/value-objects/judge-reason.vo';
import type { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';

export const MAX_REASONS = 5;

export const MAX_REASONS_PER_CRITERION = 3;

export interface ReferenceVerdict {
  readonly met: boolean;
  readonly reasons: readonly CitedReason[];
}

export interface ClaimVerdict extends ReferenceVerdict {
  readonly index: number;
}

export interface Verdict {
  readonly reference: ReferenceVerdict;
  readonly claims: readonly ClaimVerdict[];
}

export type GroundedVerdict =
  | {
      readonly grounded: true;
      readonly reference: boolean;
      readonly claimResults: readonly boolean[];
      readonly reasons: readonly JudgeReason[];
    }
  | { readonly grounded: false; readonly failure: 'unreadable' | 'ungrounded' };

const UNREADABLE: GroundedVerdict = { grounded: false, failure: 'unreadable' };

const UNGROUNDED: GroundedVerdict = { grounded: false, failure: 'ungrounded' };

const readableReasons = (reasons: readonly CitedReason[]): boolean =>
  reasons.length > 0 && reasons.length <= MAX_REASONS_PER_CRITERION;

const mostlyGrounded = (
  reasons: readonly CitedReason[],
  evidence: JudgeEvidence,
): readonly JudgeReason[] | null => {
  const grounded = evidence.groundedReasons(reasons);

  return grounded.length * 2 > reasons.length ? grounded : null;
};

export const groundedVerdict = (
  criteria: JudgeCriteria,
  verdict: Verdict,
  evidence: JudgeEvidence,
): GroundedVerdict => {
  const claims = [...verdict.claims].sort(
    (one, other) => one.index - other.index,
  );

  if (
    !readableReasons(verdict.reference.reasons) ||
    claims.length !== criteria.claims.length ||
    claims.some(
      (each, at) => each.index !== at || !readableReasons(each.reasons),
    )
  ) {
    return UNREADABLE;
  }

  const reference = mostlyGrounded(verdict.reference.reasons, evidence);

  if (!reference) {
    return UNGROUNDED;
  }

  const reasons: JudgeReason[] = [...reference];

  for (const claim of claims) {
    const grounded = mostlyGrounded(claim.reasons, evidence);

    if (!grounded) {
      return UNGROUNDED;
    }

    reasons.push(...grounded.map((each) => each.aboutClaim(claim.index)));
  }

  return {
    grounded: true,
    reference: verdict.reference.met,
    claimResults: claims.map((each) => each.met),
    reasons,
  };
};
