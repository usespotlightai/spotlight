import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const CORRECTED_RUNS = Symbol('REPLAYS_CORRECTED_RUNS');

// Which runs a correction faults for their own work; maintenance owns corrections and provides this port.
export interface CorrectedRunsPort {
  correctedAmong(runs: readonly RunId[]): Promise<ReadonlySet<string>>;

  // The note positions of the replies that corrected each run, by the classification that counts corrections towards patterns.
  correctingRepliesAmong(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, readonly number[]>>;
}
