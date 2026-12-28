import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TaskNotReopenableError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(taskId: string) {
    super(
      `A message can’t reopen task ${taskId} because it’s still in progress or already completed.`,
    );
    this.name = 'TaskNotReopenableError';
  }
}
