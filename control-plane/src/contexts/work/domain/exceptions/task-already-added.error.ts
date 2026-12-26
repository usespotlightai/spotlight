import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export class TaskAlreadyAddedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: TaskId) {
    super(
      `Task ${id.value} already exists. Open the existing task or use a new ID.`,
    );
    this.name = 'TaskAlreadyAddedError';
  }
}
