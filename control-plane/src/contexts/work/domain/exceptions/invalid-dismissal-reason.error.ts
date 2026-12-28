import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidDismissalReasonError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`Dismissal reason ${reason}.`);
    this.name = 'InvalidDismissalReasonError';
  }
}
