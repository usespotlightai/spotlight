import type { Money } from '@replays/domain/value-objects/money.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// The searches of the line committed most of the month's search ceiling; the station is the one whose search crossed it.
export class SearchMonthNearlySpent implements DomainEvent {
  readonly kind = 'line-search-budget.nearly-spent';

  constructor(
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly lineId: LineId,
    readonly stationId: StationId,
    readonly month: Date,
    readonly committed: Money,
    readonly ceiling: Money,
    readonly sizedFrom: Money | null,
  ) {}
}
