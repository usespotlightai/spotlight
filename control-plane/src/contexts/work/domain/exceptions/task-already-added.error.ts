import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export class TaskAlreadyAddedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: TaskId) {
    super(`Task ${id.value} was added already. Read it, or send a new id.`);
    this.name = 'TaskAlreadyAddedError';
  }
}
