import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { sameRepositoryName } from '@shared-kernel/domain/services/repository-names';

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

/** A commit that a check ran on: the HEAD of a clone with nothing uncommitted. */
export interface CheckedCommit {
  readonly repository: string;
  readonly commit: string;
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

export const MAX_CHECKED_COMMITS = 20;

const COMMIT = /^[0-9a-f]{7,64}$/;

export class HistoryCheck {
  private constructor(
    readonly command: string,
    readonly at: Date,
    readonly results: readonly CheckedCorrection[],
    readonly commits: readonly CheckedCommit[],
  ) {}

  static of(input: {
    command: string;
    at: Date;
    results: readonly CheckedCorrection[];
    commits?: readonly CheckedCommit[];
  }): HistoryCheck {
    const commits = input.commits ?? [];
    const command = input.command.trim();

    if (!command || command.length > MAX_COMMAND) {
      throw new InvalidPatternError(
        `history check names its command in at most ${MAX_COMMAND} characters`,
      );
    }

    if (input.results.length === 0) {
      throw new InvalidPatternError(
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
      throw new InvalidPatternError(
        `history check names at most ${MAX_CHECKED_PATHS} paths per correction, each of at most ${MAX_CHECKED_PATH} characters`,
      );
    }

    if (
      input.results.some(
        (each) => !Number.isInteger(each.pathsOmitted) || each.pathsOmitted < 0,
      )
    ) {
      throw new InvalidPatternError(
        'history check counts the paths it left out as a whole number of at least 0',
      );
    }

    const ids = input.results.map((each) => each.correctionId.value);

    if (new Set(ids).size !== ids.length) {
      throw new InvalidPatternError(
        'history check reports each correction once',
      );
    }

    if (
      commits.length > MAX_CHECKED_COMMITS ||
      commits.some(
        (each) =>
          !each.repository.trim() ||
          each.repository.length > MAX_CHECKED_PATH ||
          !COMMIT.test(each.commit),
      )
    ) {
      throw new InvalidPatternError(
        `history check names at most ${MAX_CHECKED_COMMITS} commits, each a repository and a commit hash`,
      );
    }

    if (
      new Set(commits.map((each) => each.repository)).size !== commits.length
    ) {
      throw new InvalidPatternError(
        'history check names one commit per repository',
      );
    }

    return new HistoryCheck(command, input.at, input.results, commits);
  }

  // The commit the check ran on in a repository, or null when it ran on uncommitted changes there, with --overlay, or before Spotlight kept commits.
  commitIn(repository: string): string | null {
    return (
      this.commits.find((each) =>
        sameRepositoryName(each.repository, repository),
      )?.commit ?? null
    );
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
