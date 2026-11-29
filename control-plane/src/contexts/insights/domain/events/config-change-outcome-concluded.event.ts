import type { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class ConfigChangeOutcomeConcluded implements DomainEvent {
  readonly kind = 'config-change-outcome.concluded';

  constructor(
    readonly outcomeId: ConfigChangeOutcomeId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly stationId: StationId,
    readonly worse: boolean,
  ) {}
}
