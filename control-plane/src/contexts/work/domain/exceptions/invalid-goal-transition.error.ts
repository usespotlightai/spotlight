import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidGoalTransitionError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(reason: string) {
    super(reason);
    this.name = 'InvalidGoalTransitionError';
  }
}
