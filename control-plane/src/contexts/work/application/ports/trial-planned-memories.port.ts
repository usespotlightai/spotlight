import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { PlannedMemorySet } from '@work/application/ports/station-memories.port';

export const TRIAL_PLANNED_MEMORIES = Symbol('TRIAL_PLANNED_MEMORIES');

export interface TrialPlannedMemoriesPort {
  /** The memory sets a trial replays as planned, in place of those that stand at their scopes; none for a baseline. */
  ofTrial(runId: RunId): Promise<readonly PlannedMemorySet[]>;
}
