import { InvalidStationJudgeError } from '@lines/domain/exceptions/invalid-station-judge.error';
import { WrittenText } from '@lines/domain/value-objects/written-text';
import {
  ALL_CLAIMS,
  isMustHoldAmong,
  isPassThreshold,
} from '@shared-kernel/domain/value-objects/claim-share';
import {
  MAX_CLAIM_LENGTH,
  MAX_CLAIMS,
} from '@shared-kernel/domain/value-objects/judge-criteria.vo';

export { ALL_CLAIMS };

class InvalidClaimError extends InvalidStationJudgeError {
  constructor(reason: string) {
    super('claims', `each ${reason}`);
  }
}

const claimsOf = (written: readonly string[]): readonly string[] => {
  if (
    !Array.isArray(written) ||
    written.length === 0 ||
    written.length > MAX_CLAIMS
  ) {
    throw new InvalidStationJudgeError(
      'claims',
      `must list 1 to ${MAX_CLAIMS} claims`,
    );
  }

  return written.map((each: string) =>
    WrittenText.of(each, MAX_CLAIM_LENGTH, InvalidClaimError).trim(),
  );
};

export class StationJudge {
  private constructor(
    readonly claims: readonly string[],
    readonly passThreshold: number,
    // Claims a run must meet whatever the threshold; the threshold is read on the others.
    readonly mustHold: readonly string[],
  ) {}

  static of(input: {
    claims: readonly string[];
    passThreshold?: number | null;
    mustHold?: readonly string[] | null;
  }): StationJudge {
    const claims = claimsOf(input.claims);
    const passThreshold = input.passThreshold ?? ALL_CLAIMS;
    const mustHold = (input.mustHold ?? []).map((each) =>
      typeof each === 'string' ? each.trim() : each,
    );

    if (!isPassThreshold(passThreshold)) {
      throw new InvalidStationJudgeError(
        'passThreshold',
        'must be above 0, up to 1',
      );
    }
    if (!Array.isArray(mustHold) || !isMustHoldAmong(claims, mustHold)) {
      throw new InvalidStationJudgeError(
        'mustHold',
        'must each be one of the claims, once',
      );
    }
    return new StationJudge(claims, passThreshold, mustHold);
  }

  // Must-hold claims are written only where there are any, so a judge without them keeps its rubric version.
  get criteria(): string {
    return JSON.stringify({
      claims: this.claims,
      passThreshold: this.passThreshold,
      ...(this.mustHold.length > 0 ? { mustHold: this.mustHold } : {}),
    });
  }

  rubricVersion(sha256: (text: string) => string): string {
    return sha256(this.criteria);
  }

  equals(other: StationJudge): boolean {
    return this.criteria === other.criteria;
  }
}
