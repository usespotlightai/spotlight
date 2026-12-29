const PASSED_CONCLUSIONS: readonly string[] = ['success', 'neutral', 'skipped'];

// A check that GitHub ended without a verdict, as when a newer push superseded its suite.
const CANCELLED_CONCLUSIONS: readonly string[] = ['cancelled', 'stale'];

const COMPLETED = 'completed';

export type CheckRunState = 'passed' | 'pending' | 'failed' | 'cancelled';

export type HeadChecksState =
  | 'passing'
  | 'pending'
  | 'failing'
  | 'cancelled'
  | 'none';

export interface CheckRunReading {
  readonly status: string | null;
  readonly conclusion: string | null;
}

/**
 * Where the checks of a commit stand. A check passed on success, neutral or skipped, was cancelled on
 * cancelled or stale, and failed on any other end, such as failure, timed_out, startup_failure or
 * action_required. The commit is failing once any check failed, pending while any has not ended,
 * cancelled when a check was cancelled and none failed, passing once all passed, and none while GitHub
 * reports no check at all. A reading without a status, as a job's step is read, is judged by its conclusion
 * alone, and a check with no conclusion yet is pending, whatever its status.
 */
export const HeadChecks = {
  stateOfRun({ status, conclusion }: CheckRunReading): CheckRunState {
    return (status ?? COMPLETED) === COMPLETED
      ? HeadChecks.stateOfConclusion(conclusion)
      : 'pending';
  },

  stateOfConclusion(conclusion: string | null): CheckRunState {
    if (conclusion === null) {
      return 'pending';
    }
    if (PASSED_CONCLUSIONS.includes(conclusion)) {
      return 'passed';
    }

    return CANCELLED_CONCLUSIONS.includes(conclusion) ? 'cancelled' : 'failed';
  },

  failed(run: CheckRunReading): boolean {
    return HeadChecks.stateOfRun(run) === 'failed';
  },

  stateOf(runs: readonly CheckRunReading[]): HeadChecksState {
    return HeadChecks.together(runs.map((run) => HeadChecks.stateOfRun(run)));
  },

  together(states: readonly CheckRunState[]): HeadChecksState {
    if (states.length === 0) {
      return 'none';
    }
    if (states.includes('failed')) {
      return 'failing';
    }
    if (states.includes('pending')) {
      return 'pending';
    }

    return states.includes('cancelled') ? 'cancelled' : 'passing';
  },
};
