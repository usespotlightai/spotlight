import type { ChangeVerdict } from '@maintenance/domain/services/config-change-verdict';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// Spotlight came to its before/after verdict on the merged config change of the pattern's search.
export class PatternChangeJudged implements DomainEvent {
  readonly kind = 'pattern.change-judged';

  constructor(
    readonly patternId: PatternId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly pullRequest: string,
    readonly verdict: ChangeVerdict,
  ) {}
}
