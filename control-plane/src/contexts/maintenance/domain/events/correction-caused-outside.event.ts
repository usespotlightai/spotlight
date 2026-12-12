import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// Spotlight found a cause outside the station for a correction, as the base moving under the run: its send-back may no longer fail its run (R11-P3-34).
export class CorrectionCausedOutside implements DomainEvent {
  readonly kind = 'correction.caused-outside';

  constructor(
    readonly correctionId: CorrectionId,
    readonly workspaceId: WorkspaceId,
    readonly lineId: LineId,
    readonly stationId: StationId,
    readonly runId: RunId,
  ) {}
}
