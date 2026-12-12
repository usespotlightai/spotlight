import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const CORRECTED_RUNS = Symbol('REPLAYS_CORRECTED_RUNS');

export interface CorrectedRunsDto {
  // Runs a correction faults for their own work.
  readonly faulted: ReadonlySet<string>;
  // Runs no correction faults yet, with one that may once grouping classifies it.
  readonly awaiting: ReadonlySet<string>;
  // Runs whose team retracted a correction of them as no fault of the agent's, and that no correction faults: people sending them back does not put them on the sent-back side.
  readonly retracted: ReadonlySet<string>;
}

// Which runs a correction faults for their own work, and which wait for one to be classified; maintenance owns corrections and provides this port.
export interface CorrectedRunsPort {
  correctedAmong(runs: readonly RunId[]): Promise<CorrectedRunsDto>;

  // The note positions of the replies that corrected each run, by the classification that counts corrections towards patterns.
  correctingRepliesAmong(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, readonly number[]>>;
}
