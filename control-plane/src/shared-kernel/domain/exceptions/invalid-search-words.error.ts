import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidSearchWordsError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`Search ${reason}.`);
    this.name = 'InvalidSearchWordsError';
  }
}
