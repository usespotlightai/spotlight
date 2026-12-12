import type { LeftOutCause } from '@insights/domain/value-objects/left-out-cause';
import type { RunEndingCauseContract } from '@runs/application/contracts/run-failure.contract';

export const RUN_ENDING_CAUSES = Symbol('INSIGHTS_RUN_ENDING_CAUSES');

// Why a run stopped, as Runs says: in its own work, or for a reason outside it.
export type RunStop = RunEndingCauseContract;

// Maintenance owns which stops are outside a station (outside-cause); it implements this port.
export interface RunEndingsPort {
  /** Why a run that stopped so stopped outside its station's work, by maintenance's rule; null when it stopped in that work, or did not stop. */
  outsideCauseOf(stop: RunStop | null): LeftOutCause | null;
}
