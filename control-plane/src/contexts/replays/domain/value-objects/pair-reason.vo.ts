import { InvalidJudgeReasonError } from '@replays/domain/exceptions/invalid-judge-reason.error';

const MAX_REASON_CHARS = 1_000;

const MAX_CITED = 10;

const distinct = (ids: readonly string[]): readonly string[] => [
  ...new Set(ids.map((each) => each.trim()).filter(Boolean)),
];

const distinctSteps = (steps: readonly number[]): readonly number[] => [
  ...new Set(steps),
];

/** One reason of a side-by-side verdict: what it says, and the hunks or, in a pair of notes, the steps it rests on. */
export class PairReason {
  private constructor(
    readonly text: string,
    readonly runHunks: readonly string[],
    readonly otherHunks: readonly string[],
    readonly runSteps: readonly number[],
    readonly otherSteps: readonly number[],
  ) {}

  static of(input: {
    text: string;
    runHunks: readonly string[];
    otherHunks: readonly string[];
    runSteps?: readonly number[];
    otherSteps?: readonly number[];
  }): PairReason {
    const text = input.text.trim();
    const runHunks = distinct(input.runHunks);
    const otherHunks = distinct(input.otherHunks);
    const runSteps = distinctSteps(input.runSteps ?? []);
    const otherSteps = distinctSteps(input.otherSteps ?? []);
    const cited =
      runHunks.length + otherHunks.length + runSteps.length + otherSteps.length;

    if (!text || text.length > MAX_REASON_CHARS) {
      throw new InvalidJudgeReasonError(
        `must be 1 to ${MAX_REASON_CHARS} characters`,
      );
    }
    if (cited === 0 || cited > MAX_CITED) {
      throw new InvalidJudgeReasonError(
        `must cite 1 to ${MAX_CITED} hunks or steps of the two runs`,
      );
    }

    return new PairReason(text, runHunks, otherHunks, runSteps, otherSteps);
  }
}
