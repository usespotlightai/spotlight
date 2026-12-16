import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class PatternSettled implements DomainEvent {
  readonly kind = 'pattern.settled';

  constructor(
    readonly patternId: PatternId,
    readonly teamId: TeamId,
    readonly state:
      | 'filed'
      | 'dismissed'
      | 'withdrawn'
      | 'held'
      | 'resolved'
      | 'outside-change',
    readonly at: Date,
  ) {}
}
