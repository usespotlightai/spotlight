import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidPatternError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`A pattern ${reason}.`);
    this.name = 'InvalidPatternError';
  }
}
