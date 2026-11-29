import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const RUN_COUNTS = Symbol('MAINTENANCE_RUN_COUNTS');

export interface CountWindow {
  readonly from: Date;
  readonly to: Date;
}

export interface RunCountsPort {
  atStation(
    stationId: StationId,
    windows: readonly CountWindow[],
  ): Promise<readonly number[]>;
}
