import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class UnknownPatternError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(patternId: string) {
    super(`Pattern ${patternId} not found on this team.`);
    this.name = 'UnknownPatternError';
  }
}
