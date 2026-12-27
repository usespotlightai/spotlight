import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SecretVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(name: string) {
    super(`Secret ${name} has changed. Reload and try again.`);
    this.name = 'SecretVersionConflictError';
  }
}
