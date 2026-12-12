import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const RUN_SUCCESS = Symbol('MAINTENANCE_RUN_SUCCESS');

// Insights judges a run's station success by the causes of its send-backs: told one changed, it judges the run again.
export interface RunSuccessPort {
  sendBackCauseChanged(runIds: readonly RunId[]): Promise<void>;
}
