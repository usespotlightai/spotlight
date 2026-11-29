import { InvalidCorrectionPatternError } from '@maintenance/domain/exceptions/invalid-correction-pattern.error';
import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';

export const CHECK_OUTCOMES = [
  'caught',
  'missed',
  'too-wide',
  'not-checkable',
] as const;

export type CheckOutcome = (typeof CHECK_OUTCOMES)[number];

export interface CheckedCorrection {
  readonly correctionId: CorrectionId;
  readonly outcome: CheckOutcome;
  readonly paths: readonly string[];
  readonly pathsOmitted: number;
}

export interface CheckTally {
  readonly caught: number;
  readonly missed: number;
  readonly tooWide: number;
  readonly notCheckable: number;
}

const MAX_COMMAND = 2_000;

export const MAX_CHECKED_PATHS = 100;

export const MAX_CHECKED_PATH = 1_000;

export class HistoryCheck {
  private constructor(
    readonly command: string,
    readonly at: Date,
    readonly results: readonly CheckedCorrection[],
  ) {}

  static of(input: {
    command: string;
    at: Date;
    results: readonly CheckedCorrection[];
  }): HistoryCheck {
    const command = input.command.trim();

    if (!command || command.length > MAX_COMMAND) {
      throw new InvalidCorrectionPatternError(
        `history check names its command in at most ${MAX_COMMAND} characters`,
      );
    }

    if (input.results.length === 0) {
      throw new InvalidCorrectionPatternError(
        'history check reports at least one correction',
      );
    }

    if (
      input.results.some(
        (each) =>
          each.paths.length > MAX_CHECKED_PATHS ||
          each.paths.some((path) => path.length > MAX_CHECKED_PATH),
      )
    ) {
      throw new InvalidCorrectionPatternError(
        `history check names at most ${MAX_CHECKED_PATHS} paths per correction, each of at most ${MAX_CHECKED_PATH} characters`,
      );
    }

    if (
      input.results.some(
        (each) => !Number.isInteger(each.pathsOmitted) || each.pathsOmitted < 0,
      )
    ) {
      throw new InvalidCorrectionPatternError(
        'history check counts the paths it left out as a whole number of at least 0',
      );
    }

    const ids = input.results.map((each) => each.correctionId.value);

    if (new Set(ids).size !== ids.length) {
      throw new InvalidCorrectionPatternError(
        'history check reports each correction once',
      );
    }

    return new HistoryCheck(command, input.at, input.results);
  }

  get tally(): CheckTally {
    const count = (outcome: CheckOutcome) =>
      this.results.filter((each) => each.outcome === outcome).length;

    return {
      caught: count('caught'),
      missed: count('missed'),
      tooWide: count('too-wide'),
      notCheckable: count('not-checkable'),
    };
  }
}
