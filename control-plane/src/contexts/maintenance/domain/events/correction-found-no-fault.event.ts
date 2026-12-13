import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// Grouping classified a correction that awaited it and found no mistake: it faults no run, as before, but a run it held off calibration's sides meanwhile is now known not to be faulted by it, so its calibrations read their sides again (R11-P3-49 follow-up). A classification that faults the run records CorrectionFaultChanged instead.
export class CorrectionFoundNoFault implements DomainEvent {
  readonly kind = 'correction.found-no-fault';

  constructor(
    readonly correctionId: CorrectionId,
    readonly workspaceId: WorkspaceId,
    readonly lineId: LineId,
    readonly stationId: StationId,
    readonly runId: RunId,
  ) {}
}
