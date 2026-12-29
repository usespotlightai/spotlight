import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ScopesExceedCallerError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor(key: string) {
    super(`OIDC trust ${key} grants permissions outside your token’s scopes.`);
    this.name = 'ScopesExceedCallerError';
  }
}
