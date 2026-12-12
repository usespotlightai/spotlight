import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// Whether a correction faults the run's own work changed for this run: it was recorded, classified, became a send-back, or moved to another run. Insights judges the run's station success again.
export class CorrectionFaultChanged implements DomainEvent {
  readonly kind = 'correction.fault-changed';

  constructor(
    readonly correctionId: CorrectionId,
    readonly workspaceId: WorkspaceId,
    readonly lineId: LineId,
    readonly stationId: StationId,
    readonly runId: RunId,
  ) {}
}
