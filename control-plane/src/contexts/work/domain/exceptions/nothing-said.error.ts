import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NothingSaidError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(taskId: string) {
    super(`Enter a message to reopen task ${taskId}.`);
    this.name = 'NothingSaidError';
  }
}
