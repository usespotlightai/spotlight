import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// A History check of the pattern's fix was recorded, so Spotlight judges the heads of the fix's open pull requests again.
export class PatternChecked implements DomainEvent {
  readonly kind = 'pattern.checked';

  constructor(
    readonly patternId: PatternId,
    readonly fixedIn: TaskId,
  ) {}
}
