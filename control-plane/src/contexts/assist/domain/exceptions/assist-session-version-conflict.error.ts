import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AssistSessionVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('This assist session has changed. Reload it and try again.');
    this.name = 'AssistSessionVersionConflictError';
  }
}
