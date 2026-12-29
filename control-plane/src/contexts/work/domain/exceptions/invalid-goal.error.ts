import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidGoalError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`Goal ${reason}.`);
    this.name = 'InvalidGoalError';
  }
}
