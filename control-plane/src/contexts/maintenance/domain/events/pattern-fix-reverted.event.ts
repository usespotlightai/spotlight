import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A person reverted the merged fix of the task the pattern was filed to, or the merged config change of its search, so the fix failed and the pattern waits for the team again.
export class PatternFixReverted implements DomainEvent {
  readonly kind = 'pattern.fix-reverted';

  constructor(
    readonly patternId: PatternId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    // The pull request that reverted the fix; null when an apply brought back the station config from before it.
    readonly revertedBy: PullRequestUrl | null,
    // Why, as the description of the revert says, when it says more than what it reverts.
    readonly reason: string | null,
    readonly at: Date,
  ) {}
}
