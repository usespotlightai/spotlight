import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class WorkingCopyArchiveVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string) {
    super(`Working copy archive ${id} has changed. Reload and try again.`);
    this.name = 'WorkingCopyArchiveVersionConflictError';
  }
}
