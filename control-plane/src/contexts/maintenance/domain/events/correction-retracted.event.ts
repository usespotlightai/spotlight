import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// The team retracted a correction as no fault of the agent's, or undid that: whether it counts against its run changed.
export class CorrectionRetracted implements DomainEvent {
  readonly kind = 'correction.retracted';

  constructor(
    readonly correctionId: CorrectionId,
    readonly workspaceId: WorkspaceId,
    readonly lineId: LineId,
    readonly stationId: StationId,
    readonly runId: RunId,
    readonly retracted: boolean,
  ) {}
}
