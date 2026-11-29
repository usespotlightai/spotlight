import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TaskProposalVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(taskId: string) {
    super(
      `The proposals of task ${taskId} changed since you loaded them. Please reload and try again.`,
    );
    this.name = 'TaskProposalVersionConflictError';
  }
}
