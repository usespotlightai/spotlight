import { RunFailure } from '@runs/domain/value-objects/run-failure.vo';

/** Why a run failed: in its own work, or for a reason outside it that no change to what it was asked can fix. */
export type RunEndingCauseContract =
  | 'work'
  | 'refused'
  | 'setup'
  | 'infrastructure'
  | 'cancelled';

export interface RunEndingContract {
  readonly cancelled: boolean;
  readonly failure: string | null;
}

/** Why a run that ended so failed; null for a run that did not fail, or a failure code that is not the run's own. */
export const runEndingCauseOf = (
  ending: RunEndingContract,
): RunEndingCauseContract | null => RunFailure.causeOfEnding(ending);

/** Whether the agent of a run that ended so worked: a cancelled run's did only if it waited to try again after its own work failed. */
export const ranBeforeItEnded = (ending: RunEndingContract): boolean =>
  runEndingCauseOf(ending) !== 'cancelled';
