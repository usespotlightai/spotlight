import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const CORRECTED_RUNS = Symbol('REPLAYS_CORRECTED_RUNS');

/**
 * Which runs a person corrected (maintenance owns corrections and provides
 * this port): sent back, commented on, pushed over, reverted, or messaged
 * about, unless the message was found to correct nothing.
 */
export interface CorrectedRunsPort {
  correctedAmong(runs: readonly RunId[]): Promise<ReadonlySet<string>>;

  // Those a person's reply corrected, once its classification found it corrects a mistake: never a reply that only answered the agent.
  correctedByReplyAmong(runs: readonly RunId[]): Promise<ReadonlySet<string>>;
}
