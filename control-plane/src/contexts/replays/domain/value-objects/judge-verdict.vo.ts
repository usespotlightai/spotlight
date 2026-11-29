import { InvalidReplayError } from '@replays/domain/exceptions/invalid-replay.error';
import { judgeGuidanceOf } from '@replays/domain/value-objects/judge-guidance';
import {
  ALL_CLAIMS,
  claimShareOf,
  claimsPass,
  isPassThreshold,
} from '@shared-kernel/domain/value-objects/claim-share';

export interface CitedReason {
  readonly text: string;
  readonly steps: readonly number[];
  readonly hunks: readonly string[];
  readonly claim: number | null;
}

export class JudgeVerdict {
  private constructor(
    readonly reference: boolean,
    readonly claimResults: readonly boolean[],
    readonly claims: readonly string[],
    readonly passThreshold: number,
    readonly model: string,
    readonly reasons: readonly CitedReason[],
    readonly guidance: string | null,
  ) {}

  static of(input: {
    reference: boolean;
    claimResults: readonly boolean[];
    claims: readonly string[];
    passThreshold: number;
    model: string;
    reasons: readonly CitedReason[];
    guidance: string | null;
  }): JudgeVerdict {
    const { claimResults, passThreshold } = input;

    if (claimResults.length !== input.claims.length) {
      throw new InvalidReplayError(
        'judge must name exactly the claims it marks',
      );
    }
    if (!isPassThreshold(passThreshold)) {
      throw new InvalidReplayError(
        'judge pass threshold must be above 0, up to 1',
      );
    }
    if (input.claims.length === 0 && passThreshold !== ALL_CLAIMS) {
      throw new InvalidReplayError(
        'judge pass threshold applies only to claims',
      );
    }

    const verdict = new JudgeVerdict(
      input.reference,
      [...claimResults],
      [...input.claims],
      passThreshold,
      input.model,
      input.reasons.map((each) => ({
        text: each.text,
        steps: [...each.steps],
        hunks: [...each.hunks],
        claim: each.claim,
      })),
      null,
    );

    return verdict.passes
      ? verdict
      : new JudgeVerdict(
          verdict.reference,
          verdict.claimResults,
          verdict.claims,
          verdict.passThreshold,
          verdict.model,
          verdict.reasons,
          judgeGuidanceOf(input.guidance),
        );
  }

  get value(): number {
    return claimShareOf([this.reference, ...this.claimResults]);
  }

  get passes(): boolean {
    return (
      this.reference &&
      (this.claims.length === 0 ||
        claimsPass(this.claimResults, this.passThreshold))
    );
  }

  equals(other: JudgeVerdict): boolean {
    return (
      this.reference === other.reference &&
      JSON.stringify(this.claimResults) ===
        JSON.stringify(other.claimResults) &&
      JSON.stringify(this.claims) === JSON.stringify(other.claims) &&
      this.passThreshold === other.passThreshold &&
      this.model === other.model &&
      JSON.stringify(this.reasons) === JSON.stringify(other.reasons) &&
      this.guidance === other.guidance
    );
  }
}
