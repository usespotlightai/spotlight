import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const CORRECTED_RUNS = Symbol('REPLAYS_CORRECTED_RUNS');

export interface CorrectedRunsDto {
  // Runs a correction faults for their own work, a person's send-back with a note among them; one with no note faults nothing.
  readonly faulted: ReadonlySet<string>;
  // Runs no correction faults yet, with one that may once grouping classifies it.
  readonly awaiting: ReadonlySet<string>;
  // The runs sent back only because the branch conflicts with its base: every correction faulting them names only that, or none faults them and the line moved their work back for it. No replay or judge of the run's own change meets that, so calibration leaves them out.
  readonly conflictOnly: ReadonlySet<string>;
  // Of conflictOnly, the runs that handed over as done and whose task the line then moved on from their station for that conflict: their work never came back to the station, yet the line overrode it.
  readonly conflictAfterDone: ReadonlySet<string>;
  // The runs a person sent back for their own change: not an agent's review, nor a correction only about a conflict with the base or one an outside cause explains.
  readonly sentBackByPerson: ReadonlySet<string>;
}

// Which runs a correction faults for their own work, and which wait for one to be classified; maintenance owns corrections and provides this port.
export interface CorrectedRunsPort {
  correctedAmong(runs: readonly RunId[]): Promise<CorrectedRunsDto>;

  // The note positions of the replies that corrected each run, by the classification that counts corrections towards patterns.
  correctingRepliesAmong(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, readonly number[]>>;
}
