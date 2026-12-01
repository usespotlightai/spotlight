const PASSED_CONCLUSIONS: readonly string[] = ['success', 'neutral', 'skipped'];

const COMPLETED = 'completed';

export type CheckRunState = 'passed' | 'pending' | 'failed';

export type HeadChecksState = 'passing' | 'pending' | 'failing' | 'none';

export interface CheckRunReading {
  readonly status: string | null;
  readonly conclusion: string | null;
}

/**
 * Where the checks on the head commit of a pull request stand, the way GitHub rolls them up:
 * failing once any check ended other than passed, pending while any has not ended, passing once
 * all passed, and none while GitHub reports no check at all.
 */
export const HeadChecks = {
  stateOfRun({ status, conclusion }: CheckRunReading): CheckRunState {
    if ((status ?? COMPLETED) !== COMPLETED || conclusion === null) {
      return 'pending';
    }

    return PASSED_CONCLUSIONS.includes(conclusion) ? 'passed' : 'failed';
  },

  stateOf(runs: readonly CheckRunReading[]): HeadChecksState {
    const states = runs.map((run) => HeadChecks.stateOfRun(run));

    if (states.length === 0) {
      return 'none';
    }
    if (states.includes('failed')) {
      return 'failing';
    }

    return states.includes('pending') ? 'pending' : 'passing';
  },
};
