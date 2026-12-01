import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// The station search that a pattern went to ended without a config change, so the pattern waits for the team again.
export class PatternSearchEnded implements DomainEvent {
  readonly kind = 'pattern.search-ended';

  constructor(
    readonly patternId: PatternId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly summary: string,
    readonly reason: string,
    readonly at: Date,
  ) {}
}
