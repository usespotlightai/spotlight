import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class LiveConfigChangedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('The station configuration has changed. Run another search.');
    this.name = 'LiveConfigChangedError';
  }
}
