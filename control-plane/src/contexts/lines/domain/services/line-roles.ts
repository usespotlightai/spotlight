import type { Line } from '@lines/domain/aggregates/line.aggregate';
import type { LinePlan } from '@lines/domain/value-objects/line-plan.vo';
import type { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import type { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';

export interface RoleClaimedTwice {
  readonly line: LineKey;
  readonly role: LineRole;
  readonly others: readonly LineKey[];
}

interface Claim {
  readonly line: LineKey;
  readonly role: LineRole;
}

export const roleTaken = (
  existing: readonly Line[],
  role: LineRole | null,
): boolean =>
  role !== null && existing.some((each) => each.role?.equals(role) === true);

export const rolesClaimedTwice = (
  existing: readonly Line[],
  plans: readonly LinePlan[],
): RoleClaimedTwice[] => {
  const planned = (key: LineKey) => plans.some((each) => each.key.equals(key));
  const claims: Claim[] = [
    ...existing.flatMap((line) =>
      line.role && !planned(line.key)
        ? [{ line: line.key, role: line.role }]
        : [],
    ),
    ...plans.flatMap((plan) =>
      plan.role ? [{ line: plan.key, role: plan.role }] : [],
    ),
  ];

  return claims
    .filter((claim) => planned(claim.line))
    .flatMap((claim) => {
      const others = claims
        .filter(
          (other) =>
            other.role.equals(claim.role) && !other.line.equals(claim.line),
        )
        .map((other) => other.line);

      return others.length > 0
        ? [{ line: claim.line, role: claim.role, others }]
        : [];
    });
};
