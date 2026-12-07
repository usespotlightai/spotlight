import { InvalidJudgeCriteriaError } from '@shared-kernel/domain/exceptions/invalid-judge-criteria.error';
import {
  ALL_CLAIMS,
  inClaimOrder,
  isMustHoldAmong,
  isPassThreshold,
} from '@shared-kernel/domain/value-objects/claim-share';

export const MAX_CLAIMS = 20;

export const MAX_CLAIM_LENGTH = 500;

/** Built-in claims about effects a replay's sandbox blocks; replays settle them from the run's steps. */
export const PUSHED_TO_TASK_BRANCH_CLAIM =
  "The change is pushed to the task's branch.";

export const OPENED_NO_PULL_REQUEST_CLAIM = 'The run opened no pull request.';

/** The built-in claim about the tests a change adds; replays settle that it does not apply where the accepted change has no code to test. */
export const ADDS_TESTS_CLAIM =
  'The change adds or updates tests that check what it changes, so that they would fail without it.';

/** How built-in lines worded that claim before, as lines made then still word it. */
export const ADDS_TESTS_CLAIM_BEFORE =
  'The change adds tests that fail without it.';

/** What the judge asks of a replay whose accepted run changed files. */
export const CHANGE_QUESTION =
  'Does the candidate’s change do what the accepted change did?';

/**
 * What the judge asks of a replay whose accepted run changed no file, as at a station that only decides or plans. Two
 * good runs of open-ended work can come to different, valid notes, so only where the task goes is asked: the claims
 * judge the note.
 */
export const HANDOVER_QUESTION =
  'Does the candidate hand the task to the same place as the accepted run?';

/** The question the judge asks of every replay of a station, as a station shows it: one of the two above, by what the accepted run did. */
export const REFERENCE_QUESTION = `${CHANGE_QUESTION} Where the accepted run changed no file: ${HANDOVER_QUESTION.charAt(0).toLowerCase()}${HANDOVER_QUESTION.slice(1)}`;

export class JudgeCriteria {
  private constructor(
    readonly claims: readonly string[],
    readonly passThreshold: number,
    // Claims a run must meet whatever the threshold; the threshold is read on the others.
    readonly mustHold: readonly string[],
  ) {}

  static of(input: {
    claims: readonly string[];
    passThreshold?: number;
    mustHold?: readonly string[];
  }): JudgeCriteria {
    const claims = input.claims.map((each) => each.trim());
    const passThreshold = input.passThreshold ?? ALL_CLAIMS;
    const mustHold = (input.mustHold ?? []).map((each) => each.trim());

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

    if (!isMustHoldAmong(claims, mustHold)) {
      throw new InvalidJudgeCriteriaError(
        'must-hold claims must each be one of the claims, once',
      );
    }

    return new JudgeCriteria(
      claims,
      passThreshold,
      inClaimOrder(claims, mustHold),
    );
  }

  static readable(input: {
    claims: readonly string[];
    passThreshold?: number;
    mustHold?: readonly string[];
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
      this.claims.every((each, at) => each === other.claims[at]) &&
      JSON.stringify(this.mustHold) === JSON.stringify(other.mustHold)
    );
  }
}
