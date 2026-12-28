import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class PoolTokenAlreadyUsedError extends DomainError {
  readonly kind = 'invalid' as const;

  readonly field = 'token';

  readonly because =
    'has already been used. Provide a new single-use pool token';

  constructor() {
    super('This pool token has already been used. Provide a new token.');
    this.name = 'PoolTokenAlreadyUsedError';
  }
}
