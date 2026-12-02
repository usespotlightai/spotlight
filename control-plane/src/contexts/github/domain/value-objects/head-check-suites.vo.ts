import {
  HeadChecks,
  type HeadChecksState,
} from '@github/domain/services/head-checks';

export interface CheckSuiteReport {
  readonly id: number;
  readonly head: string;
  readonly app: string | null;
  readonly conclusion: string | null;
  readonly completedAt: Date;
  /** The names of the failed checks of the suite, where they were read; none otherwise. */
  readonly failed?: readonly string[];
}

export interface ReportedSuite {
  readonly id: number;
  readonly app: string | null;
  readonly conclusion: string | null;
  readonly completedAt: Date;
  readonly failed: readonly string[];
}

/**
 * The check suites GitHub reported as completed on the head commit of a pull request. A push sets the head
 * and forgets the suites of the commit before it. Until a push names the head, the latest completed suite
 * names it. GitHub reports a suite only once it completes, so a suite that still runs is not here.
 */
export class HeadCheckSuites {
  private constructor(
    readonly head: string,
    readonly pushed: boolean,
    readonly suites: readonly ReportedSuite[],
  ) {}

  static pushedTo(head: string): HeadCheckSuites {
    return new HeadCheckSuites(head, true, []);
  }

  static of(input: {
    head: string;
    pushed: boolean;
    suites: readonly ReportedSuite[];
  }): HeadCheckSuites {
    return new HeadCheckSuites(input.head, input.pushed, [...input.suites]);
  }

  static first(report: CheckSuiteReport): HeadCheckSuites {
    return new HeadCheckSuites(report.head, false, [suiteOf(report)]);
  }

  /** Where the reported suites put the head: none until a suite completed on it. */
  get state(): HeadChecksState {
    return HeadChecks.stateOf(
      this.suites.map((each) => ({
        status: 'completed',
        conclusion: each.conclusion,
      })),
    );
  }

  /** The checks that failed on the head, such as api / test, or the app of a failed suite whose checks were not named. */
  get failed(): readonly string[] {
    return this.suites
      .filter((each) =>
        HeadChecks.failed({ status: 'completed', conclusion: each.conclusion }),
      )
      .flatMap((each) =>
        each.failed.length > 0
          ? each.failed
          : [each.app ?? `Check suite ${each.id}`],
      );
  }

  reported(report: CheckSuiteReport): HeadCheckSuites {
    if (report.head !== this.head) {
      return this.pushed || !this.before(report.completedAt)
        ? this
        : HeadCheckSuites.first(report);
    }

    const known = this.suites.find((each) => each.id === report.id);

    if (known && known.completedAt.getTime() > report.completedAt.getTime()) {
      return this;
    }

    const suite = suiteOf(report, known);

    return known && sameSuite(known, suite)
      ? this
      : new HeadCheckSuites(this.head, this.pushed, [
          ...this.suites.filter((each) => each.id !== report.id),
          suite,
        ]);
  }

  private before(at: Date): boolean {
    return this.suites.every(
      (each) => each.completedAt.getTime() < at.getTime(),
    );
  }
}

// A report of the same completion that names no check keeps the names an earlier report of it read.
const suiteOf = (
  report: CheckSuiteReport,
  known?: ReportedSuite,
): ReportedSuite => {
  const named = report.failed ?? [];
  const kept =
    known !== undefined &&
    known.completedAt.getTime() === report.completedAt.getTime()
      ? known.failed
      : [];

  return {
    id: report.id,
    app: report.app,
    conclusion: report.conclusion,
    completedAt: report.completedAt,
    failed: named.length > 0 ? [...named] : [...kept],
  };
};

const sameSuite = (one: ReportedSuite, other: ReportedSuite): boolean =>
  one.app === other.app &&
  one.conclusion === other.conclusion &&
  one.completedAt.getTime() === other.completedAt.getTime() &&
  one.failed.length === other.failed.length &&
  one.failed.every((name, at) => other.failed[at] === name);
