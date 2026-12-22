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

/** What GitHub reported of the checks on one commit, and their runs again. */
export interface CommitChecks {
  readonly head: string;
  readonly suites: readonly ReportedSuite[];
  readonly reruns: readonly ScheduledRerun[];
}

/**
 * The check suites GitHub reported as completed on the head commit of a pull request. A push sets the head
 * and forgets the suites of the commit before it. Until a push names the head, the latest completed suite
 * names it. GitHub reports a suite only once it completes, so a suite that still runs is not here.
 *
 * GitHub can report a suite before Spotlight hears of the push of its commit, and reports it once. So a suite
 * that completed on another commit since the last push waits elsewhere, with its rerun, for a push that names its commit.
 */
export class HeadCheckSuites {
  private constructor(
    readonly head: string,
    readonly pushed: boolean,
    readonly suites: readonly ReportedSuite[],
    readonly reruns: readonly ScheduledRerun[],
    /** When the push that names the head was made: null until one does, and where it was stored without its time. */
    readonly pushedAt: Date | null,
    readonly elsewhere: readonly CommitChecks[],
  ) {}

  static pushed(head: string, at: Date): HeadCheckSuites {
    return new HeadCheckSuites(head, true, [], [], at, []);
  }

  static of(input: {
    head: string;
    pushed: boolean;
    suites: readonly ReportedSuite[];
    reruns?: readonly ScheduledRerun[];
    pushedAt?: Date | null;
    elsewhere?: readonly CommitChecks[];
  }): HeadCheckSuites {
    return new HeadCheckSuites(
      input.head,
      input.pushed,
      [...input.suites],
      [...(input.reruns ?? [])],
      input.pushedAt ?? null,
      [...(input.elsewhere ?? [])],
    );
  }

  static first(report: CheckSuiteReport): HeadCheckSuites {
    return new HeadCheckSuites(
      report.head,
      false,
      [suiteOf(report)],
      [],
      null,
      [],
    );
  }

  static rerunFirst(head: string, rerun: SuiteRerun): HeadCheckSuites {
    return new HeadCheckSuites(head, false, [], [scheduled(rerun)], null, []);
  }

  /** Where the reported suites put the head: none until a suite completed on it. */
  get state(): HeadChecksState {
    return HeadChecks.stateOf(
      this.suites.map(({ conclusion }) => ({ conclusion })),
    );
  }

  /** The checks that failed on the head, such as api / test, or the app of a failed suite whose checks were not named. */
  get failed(): readonly string[] {
    return this.suites
      .filter((each) => HeadChecks.failed({ conclusion: each.conclusion }))
      .flatMap((each) =>
        each.failed.length > 0
          ? each.failed
          : [each.app ?? `Check suite ${each.id}`],
      );
  }

  pushedAfter(at: Date): boolean {
    return this.pushedAt !== null && this.pushedAt.getTime() > at.getTime();
  }

  /** The checks of the pushed commit come with it. Those that completed on another before this push are of a commit it left behind. */
  pushedTo(head: string, at: Date): HeadCheckSuites {
    const { suites, reruns, elsewhere } = this.movedTo(head);
    const since = (each: Date): boolean => each.getTime() >= at.getTime();

    return new HeadCheckSuites(
      head,
      true,
      suites,
      reruns,
      at,
      elsewhere
        .map((each) => ({
          head: each.head,
          suites: each.suites.filter(({ completedAt }) => since(completedAt)),
          reruns: each.reruns.filter(({ failedAt }) => since(failedAt)),
        }))
        .filter((each) => each.suites.length > 0 || each.reruns.length > 0),
    );
  }

  reported(report: CheckSuiteReport): HeadCheckSuites {
    const now = this.guessing(report.head, report.completedAt);
    const known = now.on(report.head);
    const suites = withReport(known.suites, report);

    return suites === known.suites
      ? now
      : now.keeping({
          ...known,
          suites,
          reruns: known.reruns.filter(
            (each) =>
              each.suite !== report.id ||
              each.failedAt.getTime() >= report.completedAt.getTime(),
          ),
        });
  }

  rerunning(head: string, rerun: SuiteRerun): HeadCheckSuites {
    const now = this.guessing(head, rerun.failedAt);
    const known = now.on(head);

    return knowsAtOrAfter(known, rerun)
      ? now
      : now.keeping({
          ...known,
          reruns: [
            ...known.reruns.filter((each) => each.suite !== rerun.suite),
            scheduled(rerun),
          ],
        });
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
      ? this.withReruns(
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
        ? this.withReruns(this.reruns.filter((each) => each !== refused))
        : this,
      refused,
    };
  }

  private withReruns(reruns: readonly ScheduledRerun[]): HeadCheckSuites {
    return this.keeping({ ...this.on(this.head), reruns });
  }

  private get commits(): readonly CommitChecks[] {
    return [
      { head: this.head, suites: this.suites, reruns: this.reruns },
      ...this.elsewhere,
    ];
  }

  private on(head: string): CommitChecks {
    return (
      this.commits.find((each) => each.head === head) ?? {
        head,
        suites: [],
        reruns: [],
      }
    );
  }

  private keeping(checks: CommitChecks): HeadCheckSuites {
    const ofHead = checks.head === this.head;

    return new HeadCheckSuites(
      this.head,
      this.pushed,
      ofHead ? checks.suites : this.suites,
      ofHead ? checks.reruns : this.reruns,
      this.pushedAt,
      ofHead
        ? this.elsewhere
        : [
            ...this.elsewhere.filter((each) => each.head !== checks.head),
            checks,
          ],
    );
  }

  // Another commit is the head: its checks come from elsewhere, and those of the commit before go there.
  private movedTo(head: string): HeadCheckSuites {
    const { suites, reruns } = this.on(head);

    return new HeadCheckSuites(
      head,
      this.pushed,
      suites,
      reruns,
      this.pushedAt,
      this.commits.filter((each) => each.head !== head),
    );
  }

  // Until a push names the head, checks that completed later than all of the head's name theirs.
  private guessing(head: string, at: Date): HeadCheckSuites {
    const latest = [
      ...this.suites.map(({ completedAt }) => completedAt),
      ...this.reruns.map(({ failedAt }) => failedAt),
    ].every((each) => each.getTime() < at.getTime());

    return head !== this.head && !this.pushed && latest
      ? this.movedTo(head)
      : this;
  }
}

// A delivery of a completion that is already known, or older than one, changes nothing.
const knowsAtOrAfter = (known: CommitChecks, rerun: SuiteRerun): boolean => {
  const at = rerun.failedAt.getTime();

  return (
    known.reruns.some(
      (each) => each.suite === rerun.suite && each.failedAt.getTime() >= at,
    ) ||
    known.suites.some(
      (each) => each.id === rerun.suite && each.completedAt.getTime() > at,
    )
  );
};

// The same suites where the report says nothing new.
const withReport = (
  suites: readonly ReportedSuite[],
  report: CheckSuiteReport,
): readonly ReportedSuite[] => {
  const known = suites.find((each) => each.id === report.id);

  if (known && known.completedAt.getTime() > report.completedAt.getTime()) {
    return suites;
  }

  const suite = suiteOf(report, known);

  return known && sameSuite(known, suite)
    ? suites
    : [...suites.filter((each) => each.id !== report.id), suite];
};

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
