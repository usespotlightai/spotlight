import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

// The pattern no longer waits for the team because of the revert at revertedAt: its task landed a fix again, or that later fix was reverted too.
export class PatternRevertOver implements DomainEvent {
  readonly kind = 'pattern.revert-over';

  constructor(
    readonly patternId: PatternId,
    readonly teamId: TeamId,
    readonly revertedAt: Date,
    readonly at: Date,
  ) {}
}
