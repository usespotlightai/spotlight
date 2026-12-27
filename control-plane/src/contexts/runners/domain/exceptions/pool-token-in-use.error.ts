import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class PoolTokenInUseError extends DomainError {
  readonly kind = 'invalid' as const;

  readonly field = 'token';

  readonly because = 'is already in use. Use a separate token for each pool';

  constructor() {
    super(
      'Another pool already uses this token. Use a separate token for each pool.',
    );
    this.name = 'PoolTokenInUseError';
  }
}
