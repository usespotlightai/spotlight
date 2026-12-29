import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class LineVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string) {
    super(`Line ${id} has changed. Reload and try again.`);
    this.name = 'LineVersionConflictError';
  }
}
