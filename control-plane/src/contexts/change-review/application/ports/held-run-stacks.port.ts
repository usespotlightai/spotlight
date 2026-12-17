import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const HELD_RUN_STACKS = Symbol('HELD_RUN_STACKS');

// Lets a run's held change stacks be drafted and checked, because someone is about to look at its work, as a calibration judging it.
export interface HeldRunStacksPort {
  wantOfRun(runId: RunId): Promise<void>;
}
