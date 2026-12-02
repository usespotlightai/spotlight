import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidTaskEditError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`A maintenance task ${reason}.`);
    this.name = 'InvalidTaskEditError';
  }
}
