import type { CanaryArm } from '@replays/domain/services/canary-reading';
import type { CanaryId } from '@replays/domain/value-objects/canary-id.vo';

export const CANARY_RUNS = Symbol('REPLAYS_CANARY_RUNS');

export interface CanaryRunRef {
  readonly runId: string;
  readonly taskId: string;
  readonly arm: CanaryArm;
}

export interface CanaryRunsPort {
  // The task runs ordered while the canary ran at its station, on either arm.
  of(canaryId: CanaryId): Promise<readonly CanaryRunRef[]>;
}
