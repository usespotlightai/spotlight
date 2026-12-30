import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class UnknownGoalError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(goalId: string) {
    super(`Goal ${goalId} not found.`);
    this.name = 'UnknownGoalError';
  }
}
