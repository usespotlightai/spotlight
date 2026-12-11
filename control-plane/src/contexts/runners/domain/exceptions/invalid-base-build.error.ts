import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidBaseBuildError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(message: string) {
    super(message);
    this.name = 'InvalidBaseBuildError';
  }
}
