import type {
  FixProof,
  FixProofKind,
} from '@maintenance/domain/services/fix-proof';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// Spotlight came to a new verdict on whether the head of a pull request of the pattern's fix removes its cause.
export class PatternFixJudged implements DomainEvent {
  readonly kind = 'pattern.fix-judged';

  constructor(
    readonly patternId: PatternId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly fixedIn: TaskId,
    readonly pullRequest: string,
    readonly head: string,
    readonly proof: FixProof,
    // The verdict on the pull request before, on any head; null when it is the first.
    readonly before: FixProofKind | null,
  ) {}
}
