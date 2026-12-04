import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const STATION_PLACEMENTS = Symbol('STATION_PLACEMENTS');

export interface StationPlacementsPort {
  placementOf(
    lineId: LineId,
    stationId: StationId,
  ): Promise<RunnerPlacement | null>;
}
