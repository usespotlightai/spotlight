import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidApiQuotaError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`GitHub API quota ${reason}.`);
    this.name = 'InvalidApiQuotaError';
  }
}
