import { InvalidJudgeReasonError } from '@replays/domain/exceptions/invalid-judge-reason.error';
import type { Citation } from '@replays/domain/value-objects/citation.vo';

const MAX_REASON_CHARS = 1_000;

const MAX_CITED = 10;

export class JudgeReason {
  private constructor(
    readonly text: string,
    readonly citations: readonly Citation[],
    readonly claim: number | null,
  ) {}

  static of(input: {
    text: string;
    citations: readonly Citation[];
    claim?: number | null;
  }): JudgeReason {
    const claim = input.claim ?? null;

    const text = input.text.trim();
    const citations = input.citations.filter(
      (each, at, all) => all.findIndex((one) => one.equals(each)) === at,
    );

    if (!text || text.length > MAX_REASON_CHARS) {
      throw new InvalidJudgeReasonError(
        `must be 1 to ${MAX_REASON_CHARS} characters`,
      );
    }
    if (citations.length === 0 || citations.length > MAX_CITED) {
      throw new InvalidJudgeReasonError(
        `must cite 1 to ${MAX_CITED} steps or hunks of its run`,
      );
    }

    if (claim !== null && (!Number.isInteger(claim) || claim < 0)) {
      throw new InvalidJudgeReasonError('must name its claim by list position');
    }

    return new JudgeReason(text, citations, claim);
  }

  aboutClaim(claim: number): JudgeReason {
    return JudgeReason.of({
      text: this.text,
      citations: this.citations,
      claim,
    });
  }
}
