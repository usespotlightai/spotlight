import { InvalidJudgeCriteriaError } from '@shared-kernel/domain/exceptions/invalid-judge-criteria.error';
import {
  ALL_CLAIMS,
  isPassThreshold,
} from '@shared-kernel/domain/value-objects/claim-share';

export const MAX_CLAIMS = 20;

export const MAX_CLAIM_LENGTH = 500;

/** Built-in claims about effects a replay's sandbox blocks; replays settle them from the run's steps. */
export const PUSHED_TO_TASK_BRANCH_CLAIM =
  "The change is pushed to the task's branch.";

export const OPENED_NO_PULL_REQUEST_CLAIM = 'The run opened no pull request.';

export const REFERENCE_QUESTION =
  'Does the candidate’s change do what the accepted change did?';

export class JudgeCriteria {
  private constructor(
    readonly claims: readonly string[],
    readonly passThreshold: number,
  ) {}

  static of(input: {
    claims: readonly string[];
    passThreshold?: number;
  }): JudgeCriteria {
    const claims = input.claims.map((each) => each.trim());
    const passThreshold = input.passThreshold ?? ALL_CLAIMS;

    if (claims.length > MAX_CLAIMS) {
      throw new InvalidJudgeCriteriaError(
        `must list at most ${MAX_CLAIMS} claims`,
      );
    }
    if (claims.some((each) => !each || each.length > MAX_CLAIM_LENGTH)) {
      throw new InvalidJudgeCriteriaError(
        `claims must each be 1 to ${MAX_CLAIM_LENGTH} characters`,
      );
    }
    if (!isPassThreshold(passThreshold)) {
      throw new InvalidJudgeCriteriaError(
        'pass threshold must be above 0, up to 1',
      );
    }
    if (claims.length === 0 && passThreshold !== ALL_CLAIMS) {
      throw new InvalidJudgeCriteriaError(
        'pass threshold applies only to claims',
      );
    }

    return new JudgeCriteria(claims, passThreshold);
  }

  static readable(input: {
    claims: readonly string[];
    passThreshold?: number;
  }): JudgeCriteria | null {
    try {
      return JudgeCriteria.of(input);
    } catch (error) {
      if (error instanceof InvalidJudgeCriteriaError) {
        return null;
      }
      throw error;
    }
  }

  equals(other: JudgeCriteria): boolean {
    return (
      this.passThreshold === other.passThreshold &&
      this.claims.length === other.claims.length &&
      this.claims.every((each, at) => each === other.claims[at])
    );
  }
}
