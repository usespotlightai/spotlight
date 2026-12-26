import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class EgressTokenAlreadyUsedError extends DomainError {
  readonly kind = 'invalid' as const;

  readonly field = 'token';

  readonly because =
    'has already been used. Provide a new single-use egress token';

  constructor() {
    super('This egress token has already been used. Provide a new token.');
    this.name = 'EgressTokenAlreadyUsedError';
  }
}
