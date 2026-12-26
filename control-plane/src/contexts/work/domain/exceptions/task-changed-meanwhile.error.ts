import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TaskChangedMeanwhileError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('Someone else updated the task. Reload it and try again.');
    this.name = 'TaskChangedMeanwhileError';
  }
}
