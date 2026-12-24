import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TaskChangedMeanwhileError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('Someone else changed the task first. Read it, then try again.');
    this.name = 'TaskChangedMeanwhileError';
  }
}
