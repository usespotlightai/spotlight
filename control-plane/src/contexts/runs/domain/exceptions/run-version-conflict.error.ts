import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class RunVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string) {
    super(`Run ${id} has changed. Reload and try again.`);
    this.name = 'RunVersionConflictError';
  }
}
