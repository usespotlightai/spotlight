import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class UnknownCanaryError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(id: string) {
    super(`Canary or config pull request ${id} not found.`);
    this.name = 'UnknownCanaryError';
  }
}
