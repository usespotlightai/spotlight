import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternSource } from '@maintenance/domain/value-objects/pattern-source';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class PatternReopened implements DomainEvent {
  readonly kind = 'pattern.reopened';

  constructor(
    readonly patternId: PatternId,
    readonly teamId: TeamId,
    readonly fixedIn: TaskId | null,
    readonly summary: string,
    readonly source: PatternSource,
    // Reopened by the before/after verdict on its search's change, which is its own lesson evidence; absent on older events.
    readonly byVerdict?: boolean,
  ) {}
}
