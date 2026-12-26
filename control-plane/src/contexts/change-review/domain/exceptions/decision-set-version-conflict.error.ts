import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class DecisionSetVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string) {
    super(`Decision set ${id} has changed. Reload and try again.`);
    this.name = 'DecisionSetVersionConflictError';
  }
}
