import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// The pattern came back more often after its search's config change merged than before, or, for a change whose pattern Spotlight cannot count on each run, Insights measured the station worse: the change may have made it worse.
export class PatternChangeWorse implements DomainEvent {
  readonly kind = 'pattern.change-worse';

  constructor(
    readonly patternId: PatternId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly pullRequest: PullRequestUrl,
    readonly before: string,
    readonly after: string,
    readonly at: Date,
    readonly counts:
      | 'pattern'
      | 'station-corrections'
      | 'station-outcome' = 'pattern',
    // An early verdict's whole days after the merge; absent or null, the whole window.
    readonly afterDays?: number | null,
    // The station took the change on a later day than it merged, so after counts since then.
    readonly sinceTake?: boolean,
  ) {}
}
