import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidCorrectionPatternError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`A correction pattern ${reason}.`);
    this.name = 'InvalidCorrectionPatternError';
  }
}
