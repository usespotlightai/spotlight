import type { Dependents } from '@identity/domain/value-objects/dependents.vo';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TeamInUseError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(key: string, dependents: Dependents) {
    super(
      `Team ${key} still has dependencies: ${dependents.described.join(', ')}`,
    );
    this.name = 'TeamInUseError';
  }
}
