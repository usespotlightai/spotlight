import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NoStackOwnerError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('A change stack requires a run with a task and a team.');
    this.name = 'NoStackOwnerError';
  }
}
