import type { ClaimFlips } from '@replays/domain/services/claim-flips';
import type { SearchWarning } from '@replays/domain/services/search-warnings';
import type { SearchSkipReason } from '@replays/domain/value-objects/search-skip-reason';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// The figures behind a skip, so its notice can say them.
export interface SkipDetail {
  readonly warning: SearchWarning | null;
  readonly claimFlips: readonly ClaimFlips[];
}

export class StationSearchSkipped implements DomainEvent {
  readonly kind = 'station-search-schedule.skipped';

  constructor(
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly lineId: LineId,
    readonly stationId: StationId,
    readonly reason: SearchSkipReason,
    readonly at: Date,
    readonly detail: SkipDetail | null = null,
  ) {}
}
