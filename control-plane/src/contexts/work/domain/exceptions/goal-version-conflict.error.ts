import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class GoalVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(goalId: string) {
    super(`Goal ${goalId} changed at the same time. Try again.`);
    this.name = 'GoalVersionConflictError';
  }
}
