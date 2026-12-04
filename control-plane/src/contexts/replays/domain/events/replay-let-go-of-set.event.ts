import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// The replay no longer holds its station's replay set: it ended, and none of its runs still occupies a runner.
export class ReplayLetGoOfSet implements DomainEvent {
  readonly kind = 'replay.let-go-of-set';

  constructor(
    readonly replayId: ReplayId,
    readonly workspaceId: WorkspaceId,
    readonly lineId: LineId,
    readonly stationId: StationId,
  ) {}
}
