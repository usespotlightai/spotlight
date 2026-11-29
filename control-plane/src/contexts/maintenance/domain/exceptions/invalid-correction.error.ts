import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidCorrectionError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`A correction ${reason}.`);
    this.name = 'InvalidCorrectionError';
  }
}
