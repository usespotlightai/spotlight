import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A station's calibration was read, read again or let go: what a search of the station is gated on changed.
export class StationCalibrationChanged implements DomainEvent {
  readonly kind = 'station-calibration.changed';

  constructor(
    readonly workspaceId: WorkspaceId,
    readonly lineId: LineId,
    readonly stationId: StationId,
  ) {}
}
