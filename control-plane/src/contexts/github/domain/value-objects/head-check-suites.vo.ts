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

/** The workflow runs of a suite whose checks failed on GitHub's side, and when to run their failed jobs again. */
export interface SuiteRerun {
  readonly suite: number;
  readonly runs: readonly number[];
  /** The names of the failed checks, as in api / test. */
  readonly checks: readonly string[];
  readonly failedAt: Date;
  readonly dueAt: Date;
}

/** A run again of a suite, and when Spotlight asked GitHub for it: null until it asks. A rerun it asked for stays, so that a webhook GitHub delivers again does not ask twice. */
export interface ScheduledRerun extends SuiteRerun {
  readonly requestedAt: Date | null;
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
    readonly reruns: readonly ScheduledRerun[] = [],
  ) {}

  static pushedTo(head: string): HeadCheckSuites {
    return new HeadCheckSuites(head, true, []);
  }

  static of(input: {
    head: string;
    pushed: boolean;
    suites: readonly ReportedSuite[];
    reruns?: readonly ScheduledRerun[];
  }): HeadCheckSuites {
    return new HeadCheckSuites(
      input.head,
      input.pushed,
      [...input.suites],
      [...(input.reruns ?? [])],
    );
  }

  static first(report: CheckSuiteReport): HeadCheckSuites {
    return new HeadCheckSuites(report.head, false, [suiteOf(report)]);
  }

  static rerunFirst(head: string, rerun: SuiteRerun): HeadCheckSuites {
    return new HeadCheckSuites(head, false, [], [scheduled(rerun)]);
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
      : new HeadCheckSuites(
          this.head,
          this.pushed,
          [...this.suites.filter((each) => each.id !== report.id), suite],
          this.reruns.filter(
            (each) =>
              each.suite !== report.id ||
              each.failedAt.getTime() >= report.completedAt.getTime(),
          ),
        );
  }

  rerunning(head: string, rerun: SuiteRerun): HeadCheckSuites {
    if (head !== this.head) {
      return this.pushed || !this.before(rerun.failedAt)
        ? this
        : HeadCheckSuites.rerunFirst(head, rerun);
    }

    return this.knowsAtOrAfter(rerun)
      ? this
      : new HeadCheckSuites(this.head, this.pushed, this.suites, [
          ...this.reruns.filter((each) => each.suite !== rerun.suite),
          scheduled(rerun),
        ]);
  }

  rerunsDueBy(now: Date): readonly SuiteRerun[] {
    return this.reruns.filter(
      (each) =>
        each.requestedAt === null && each.dueAt.getTime() <= now.getTime(),
    );
  }

  rerunsRequested(suites: readonly number[], at: Date): HeadCheckSuites {
    const asked = (each: ScheduledRerun): boolean =>
      each.requestedAt === null && suites.includes(each.suite);

    return this.reruns.some(asked)
      ? new HeadCheckSuites(
          this.head,
          this.pushed,
          this.suites,
          this.reruns.map((each) =>
            asked(each) ? { ...each, requestedAt: at } : each,
          ),
        )
      : this;
  }

  /** Forgets the rerun that GitHub would not run, and gives it back; a later failure of the suite has its own rerun. */
  rerunRefused(rerun: SuiteRerun): {
    readonly next: HeadCheckSuites;
    readonly refused: SuiteRerun | null;
  } {
    const refused =
      this.reruns.find(
        (each) =>
          each.suite === rerun.suite &&
          each.requestedAt !== null &&
          each.failedAt.getTime() === rerun.failedAt.getTime(),
      ) ?? null;

    return {
      next: refused
        ? new HeadCheckSuites(
            this.head,
            this.pushed,
            this.suites,
            this.reruns.filter((each) => each !== refused),
          )
        : this,
      refused,
    };
  }

  // A delivery of a completion that is already known, or older than one, changes nothing.
  private knowsAtOrAfter(rerun: SuiteRerun): boolean {
    const at = rerun.failedAt.getTime();

    return (
      this.reruns.some(
        (each) => each.suite === rerun.suite && each.failedAt.getTime() >= at,
      ) ||
      this.suites.some(
        (each) => each.id === rerun.suite && each.completedAt.getTime() > at,
      )
    );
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

const scheduled = (rerun: SuiteRerun): ScheduledRerun => ({
  suite: rerun.suite,
  runs: [...rerun.runs],
  checks: [...rerun.checks],
  failedAt: rerun.failedAt,
  dueAt: rerun.dueAt,
  requestedAt: null,
});

const sameSuite = (one: ReportedSuite, other: ReportedSuite): boolean =>
  one.app === other.app &&
  one.conclusion === other.conclusion &&
  one.completedAt.getTime() === other.completedAt.getTime() &&
  one.failed.length === other.failed.length &&
  one.failed.every((name, at) => other.failed[at] === name);
