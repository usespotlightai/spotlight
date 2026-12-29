import type { DecisionSetId } from '@change-review/domain/value-objects/decision-set-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

/** Decisions withdrawn with a pull request stand again, as it reopened or merged after all. */
export class DecisionsRestored implements DomainEvent {
  readonly kind = 'decision-set.restored';

  constructor(
    readonly setId: DecisionSetId,
    readonly taskId: TaskId,
    readonly restored: number,
  ) {}
}
