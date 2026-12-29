import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class ReplaySetEntriesChanged implements DomainEvent {
  readonly kind = 'replay-set.entries-changed';

  constructor(
    readonly setId: ReplaySetId,
    readonly workspaceId: WorkspaceId,
    // The set's line and station; null on events recorded before they were kept.
    readonly lineId: LineId | null,
    readonly stationId: StationId | null,
    // Whether it holds more or fewer runs than before, rather than others in their place; null on events recorded before it was kept.
    readonly sizeChanged: boolean | null,
  ) {}
}
