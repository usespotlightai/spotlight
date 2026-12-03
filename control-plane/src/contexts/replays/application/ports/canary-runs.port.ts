import type { CanaryArm } from '@replays/domain/services/canary-reading';
import type { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const CANARY_RUNS = Symbol('REPLAYS_CANARY_RUNS');

export interface CanaryRunRef {
  readonly runId: string;
  readonly taskId: string;
  readonly arm: CanaryArm;
}

export interface CanaryRunsPort {
  // The task runs ordered while the canary ran at its station, on either arm.
  of(canaryId: CanaryId): Promise<readonly CanaryRunRef[]>;

  // The task runs ordered at the station since then on its live config: how a canary there would go.
  liveAt(
    stationId: StationId,
    since: Date,
  ): Promise<readonly Omit<CanaryRunRef, 'arm'>[]>;
}
