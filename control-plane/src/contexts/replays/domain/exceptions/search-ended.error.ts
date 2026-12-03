import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SearchEndedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(searchId: string) {
    super(`Search ${searchId} has already ended.`);
    this.name = 'SearchEndedError';
  }
}
