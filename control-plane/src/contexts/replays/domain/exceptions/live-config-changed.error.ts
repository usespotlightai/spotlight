import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class LiveConfigChangedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'The station config changed since this search, so please search the station again.',
    );
    this.name = 'LiveConfigChangedError';
  }
}
