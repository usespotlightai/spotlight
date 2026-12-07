import { InvalidReplayError } from '@replays/domain/exceptions/invalid-replay.error';
import { judgeGuidanceOf } from '@replays/domain/value-objects/judge-guidance';
import type { ReferenceQuestion } from '@replays/domain/value-objects/reference-question';
import { itemAt } from '@shared-kernel/domain/item-at';
import {
  ALL_CLAIMS,
  applicableResultsOf,
  type ClaimMarks,
  claimShareOf,
  claimsHold,
  failedMustHoldOf,
  isMustHoldAmong,
  isPassThreshold,
  mustHoldAt,
} from '@shared-kernel/domain/value-objects/claim-share';

const MUST_HOLD_FAILED = 'failed must-hold claim';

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
    // Undefined on a verdict in an event written before claims could be inapplicable.
    private readonly inapplicableClaims: readonly number[] | undefined,
    // Undefined on a verdict in an event written before claims could be must-hold.
    private readonly mustHoldClaims: readonly string[] | undefined,
    // Undefined on a verdict judged before Spotlight kept which reference question it answered.
    private readonly askedQuestion?: ReferenceQuestion,
  ) {}

  static of(input: {
    reference: boolean;
    claimResults: readonly boolean[];
    claims: readonly string[];
    passThreshold: number;
    model: string;
    reasons: readonly CitedReason[];
    guidance: string | null;
    inapplicable?: readonly number[];
    mustHold?: readonly string[];
    question?: ReferenceQuestion | null;
  }): JudgeVerdict {
    const { claimResults, passThreshold } = input;
    const inapplicable = [...new Set(input.inapplicable ?? [])].sort(
      (one, other) => one - other,
    );
    const mustHold = [...(input.mustHold ?? [])];

    if (claimResults.length !== input.claims.length) {
      throw new InvalidReplayError(
        'judge must name exactly the claims it marks',
      );
    }
    if (
      inapplicable.some(
        (each) =>
          !Number.isInteger(each) || each < 0 || each >= claimResults.length,
      )
    ) {
      throw new InvalidReplayError(
        'only a claim the judge marks can be inapplicable',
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
    if (!isMustHoldAmong(input.claims, mustHold)) {
      throw new InvalidReplayError(
        'must-hold claims must each be one of the judge’s claims, once',
      );
    }

    const verdict = new JudgeVerdict(
      input.reference,
      claimResults.map((met, at) => met && !inapplicable.includes(at)),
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
      inapplicable,
      mustHold,
      input.question ?? undefined,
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
          inapplicable,
          mustHold,
          input.question ?? undefined,
        );
  }

  /** The claims that do not apply to the task, by index: they neither pass nor fail. */
  get inapplicable(): readonly number[] {
    return this.inapplicableClaims ?? [];
  }

  /** The reference question the judge answered; null on a verdict judged before Spotlight kept it. */
  get question(): ReferenceQuestion | null {
    return this.askedQuestion ?? null;
  }

  /** The claims a run must meet whatever the pass threshold. */
  get mustHold(): readonly string[] {
    return this.mustHoldClaims ?? [];
  }

  /** The judge's marks, with which claims apply and which must hold. */
  get marks(): ClaimMarks {
    return {
      results: this.claimResults,
      inapplicable: this.inapplicable,
      mustHold: mustHoldAt(this.claims, this.mustHold),
    };
  }

  /** The must-hold claims that apply and were not met, as worded. */
  get failedMustHold(): readonly string[] {
    return failedMustHoldOf(this.marks).map((at) => this.claims[at] ?? '');
  }

  /** The results of the claims that apply to the task, in order. */
  get applicableResults(): readonly boolean[] {
    return applicableResultsOf(this.claimResults, this.inapplicable);
  }

  /** The reasons of the answers that failed it: a failed must-hold claim first, named; the reference's where it was not met; and each failed claim's that applies; a failed claim the judge gave no reason for stands for itself. */
  get reasonsAgainst(): readonly CitedReason[] {
    const mustFail = failedMustHoldOf(this.marks);
    const failed = (claim: number) =>
      itemAt(this.claimResults, claim) === false &&
      !this.inapplicable.includes(claim);
    const stated = this.reasons.filter((each) =>
      each.claim === null ? !this.reference : failed(each.claim),
    );
    const named = mustFail.map((claim) => ({
      text: `${MUST_HOLD_FAILED}: “${this.claims[claim] ?? ''}”`,
      steps: [],
      hunks: [],
      claim,
    }));

    return [
      ...named,
      ...(stated.length > 0
        ? stated
        : this.claims.flatMap((text, claim) =>
            failed(claim) && !mustFail.includes(claim)
              ? [{ text, steps: [], hunks: [], claim }]
              : [],
          )),
    ];
  }

  get value(): number {
    return claimShareOf([this.reference, ...this.applicableResults]);
  }

  get passes(): boolean {
    return this.passesAt(this.passThreshold);
  }

  /** Whether the verdict passes at another threshold: every must-hold claim met, the others at the threshold; on the reference alone where no claim applies. */
  passesAt(passThreshold: number): boolean {
    return this.reference && claimsHold(this.marks, passThreshold);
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
      this.guidance === other.guidance &&
      JSON.stringify(this.inapplicable) ===
        JSON.stringify(other.inapplicable) &&
      JSON.stringify(this.mustHold) === JSON.stringify(other.mustHold) &&
      this.question === other.question
    );
  }
}
